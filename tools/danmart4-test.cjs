'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{test,after}=require('node:test');
if(process.env.GCLOUD_PROJECT!=='demo-dan-mart'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||
 process.env.FIREBASE_STORAGE_EMULATOR_HOST!=='127.0.0.1:9199'||process.env.GOOGLE_APPLICATION_CREDENTIALS)throw Error('Emulator required');
Object.assign(process.env,{METADATA_SERVER_DETECTION:'none',STORAGE_EMULATOR_HOST:'http://127.0.0.1:9199',TELEGRAM_BOT_USERNAME:'fictional_bot',TELEGRAM_BOT_TOKEN:'offline-fixture'});
const app=require('firebase-admin/app').initializeApp({projectId:'demo-dan-mart'});
const db=require('firebase-admin/firestore').getFirestore(app);
const R=require('../lib/danmart4.cjs'),{identity,run}=require('../lib/danmart4-api.cjs');
const env={VERCEL_ENV:'production',DANMART4_LIVE:'true',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',CHECK_ET_API_KEY:'fixture',
 LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'g'.repeat(40),LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-3600000).toISOString()};
const gm={uid:'gm',role:'generalAdmin'},admin={role:'administrator',tenant:'staff',uid:'demo'},number='1000000042222';
after(()=>require('firebase-admin/app').deleteApp(app));
test('strict bank dates',()=>{
 for(const s of [null,'2026-02-01','2026-02-30T12:00:00Z','2026-02-01 08:00:00','yesterday','2026-11-01T12:00:00-00:00'])assert(Number.isNaN(R.instant(s)));
 assert.equal(R.instant('2026-01-01T03:00:00+03:00'),Date.parse('2026-01-01T00:00:00Z'));
});
test('private Telegram identity, repeat orders, concurrent approvals, claims and cutoff',async()=>{
 await db.doc('users/gm').set({role:'generalAdmin'});
 const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:101,first_name:'Staff'})});
 const key=crypto.createHmac('sha256','WebAppData').update(process.env.TELEGRAM_BOT_TOKEN).digest();
 params.set('hash',crypto.createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
 const employee=await identity(db,null,null,{mode:'telegram',initData:params.toString()});
 await assert.rejects(identity(db,null,null,{mode:'telegram',initData:params.toString()+'x'}));
 const web={uid:'web:two',role:'employee'};
 const setup={number,tenant:admin.tenant,administrator:admin.uid};
 await R.create(db,gm,setup);await assert.rejects(R.create(db,gm,setup));
 const first=(await R.cfg(db).get()).data();
 assert.equal(first.cutoff.toMillis(),(await R.lot(db).get()).createTime.toMillis());
 await assert.rejects(run(db,employee,{op:'list'}));
 for(const a of [employee,web])await R.configure(db,admin,{op:'employee',id:a.uid,name:'Staff '+a.uid});
 await assert.rejects(R.configure(db,employee,{op:'pause'}));
 await assert.rejects(R.configure(db,admin,{op:'range',start:'1',end:'1000000',confirmed:true}));
 await R.configure(db,admin,{op:'range',start:'900001',end:'900009',confirmed:true});
 const start={op:'start',confirmed:true,number,confirm:'danmart4',series:(await R.cfg(db).get()).data().series};
 await assert.rejects(R.configure(db,admin,start,env));await assert.rejects(R.configure(db,gm,start,{...env,DANMART4_LIVE:'false'}));
 await R.configure(db,gm,start,env);
 const ref=i=>'FT99999999'+String(i).padStart(2,'0');
 const payload=async(i,amount=2500)=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="400"><rect width="100%" height="100%" fill="white"/><g font-size="44" font-family="Arial"><text x="90" y="80">CBE TEST ONLY</text><text x="90" y="170">Reference '+ref(i)+'</text><text x="90" y="300">Amount: ETB '+amount+'.00</text></g></svg>';
  return {op:'submit',name:i===1?'First Guest':'Other Guest',phone:'07000000'+String(i).padStart(2,'0'),nonce:crypto.randomUUID(),bytes:(await require('sharp')(Buffer.from(svg)).png().toBuffer()).toString('base64')};
 };
 let calls=0;
 const verifier=(i,patch={})=>{
  const verify=async input=>{
   calls++;assert.equal(input.accountNumber,number);assert.equal(input.expectedAmount,2500);
   const normalized=await require('../lib/checket-verify').verifyCheckEtPayment(input,{apiKey:'offline',apiUrl:'https://fixture.invalid',
    fetchImpl:async(url,{body})=>{
     assert.equal(body.get('require_receiver_match'),'1');assert.equal(body.get('account_number'),number);
     assert.equal(body.get('expected_amount'),'2500');assert(body.get('receipt_file').size>0);
     return {status:200,json:async()=>({success:true,exists:true,code:'verified',duplicate:false,
      checks:{status:'pass',receiver:'match',amount:'match'},data:{bank:'cbe',verification_method:'official',transaction_number:ref(i),
       receipt:{receiver_account:number,receiver_name:'DAN MART',transaction_date:new Date().toISOString(),status:'completed',amount:2500,currency:'ETB'}}})};
    }});
   return {...normalized,...patch};
  };
  return verify;
 };
 const send=async(a,i,patch={},p=null)=>{
  return (await run(db,a,p||await payload(i),{env,verify:verifier(i,patch)})).row;
 };
 const p=await payload(1);
 const one=await send(employee,1,{},p);
 assert.equal(one.status,'approved',JSON.stringify(one));assert.match(one.message,/First Guest/);assert(!one.message.includes('Staff'));
 assert.equal((await send(employee,1,{},p)).ticket,one.ticket);assert.equal(calls,1);
 await assert.rejects(run(db,web,{op:'one',id:one.id}));
 const [second,third]=await Promise.all([send(employee,2),send(web,3)]);
 for(const row of [one,second,third])assert.match(row.ticket,/^90000[1-9]$/,JSON.stringify(row));
 assert.equal(new Set([one.ticket,second.ticket,third.ticket]).size,3);
 assert.equal((await send(web,1)).reason,'duplicate_receipt');
 const old=await send(web,4,{transactionDate:new Date(first.cutoff.toMillis()-1).toISOString()});
 assert.equal(old.reason,'before_creation',JSON.stringify(old));
 const wrong=await send(web,5,{receiverAccountStatus:'mismatch',providerReceiverCheck:'mismatch'});
 assert.equal(wrong.reason,'account_mismatch',JSON.stringify(wrong));
 const uncertain=await send(employee,6,{transactionDate:null});
 assert.equal(uncertain.status,'pending');
 assert.equal((await run(db,admin,{op:'list',search:ref(6)},{env})).rows[0].id,uncertain.id);
 const review={op:'approve',id:uncertain.id,note:'Independent CBE record verified',reference:ref(6),amount:2500,account:number,holder:'DAN MART',confirmed:true,paid:new Date().toISOString()};
 await assert.rejects(run(db,web,review,{env}));
 await assert.rejects(run(db,admin,{...review,paid:new Date(0).toISOString()},{env}));
 assert.equal((await run(db,admin,review,{env})).row.status,'approved');
 await assert.rejects(run(db,admin,review,{env}));
 assert.match((await run(db,employee,{op:'one',id:uncertain.id})).row.message,/APPROVED/);
 await require('../lib/payment-claims').paymentClaimRef(db,ref(7)).create({lotteryId:'elsewhere',requestId:'prior'});
 assert.equal((await send(employee,7)).reason,'duplicate');
 assert.equal((await run(db,admin,{op:'list',search:one.ticket},{env})).rows.length,1);
 assert.equal((await run(db,employee,{op:'list',search:'First Guest'},{env})).rows.length,1);
 assert.equal((await run(db,admin,{op:'list'},{env})).revenue,10000);
 if(process.env.ROUND_BROWSER==='1'){
  const pic=(await payload(8)).bytes;
  await require('./danmart4-browser.cjs')({run,db,identity,initData:params.toString(),env,admin,gm,pic,
    verify:verifier(8)});
 }
 await R.configure(db,admin,{op:'pause'});
 await assert.rejects(R.configure(db,admin,{op:'range',start:'900001',end:'999999',confirmed:true}));
 assert.equal((await R.cfg(db).get()).data().cutoff.toMillis(),first.cutoff.toMillis());
 assert.equal((await db.collection('tickets').get()).size,process.env.ROUND_BROWSER==='1'?5:4);
 assert.equal((await db.collection('buyerNotificationQueue').get()).size,0);
 assert.equal((await R.lot(db).get()).data().status,'hidden');
 // Intake tests share the same register, production release guard and payment path.
 const configure=async(start,end)=>R.configure(db,admin,{op:'range',start,end,confirmed:true});
 const series=async()=>(await R.cfg(db).get()).data().series;
 await configure('000001','000004');
 const prepare={op:'prepare',confirmed:true,series:await series()};
 await assert.rejects(run(db,employee,prepare,{env}));
 await run(db,gm,prepare,{env});
 const stats=async()=>(await run(db,admin,{op:'list'},{env}));
 const baseline=(await stats()).sold;
 const availability=async preferred=>(await run(db,employee,{op:'availability',preferred},{env})).available;
 assert.equal((await stats()).preparing,true);
 for(const s of ['000000','-1','1234567','1e2','000.01',true])await assert.rejects(availability(s));
 assert(await availability('1'));assert(!await availability('000005'));
 const choose=(a,row,preferred)=>run(db,a,{op:'choose',id:row.id,preferred},{env});
 const specific=async(a,i,preferred,patch={})=>send(a,i,patch,{...await payload(i),preferred});
 const attempts=await Promise.allSettled([specific(employee,9,'1'),specific(web,10,'000001')]);
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(attempts));
 assert.equal(attempts.find(x=>x.status==='rejected').reason.safeCode,'number_unavailable_choose_another');
 const winner=attempts.findIndex(x=>x.status==='fulfilled'),held=attempts[winner].value;
 const owner=winner===0?employee:web,other=winner===0?web:employee;
 assert.equal(held.preferred,'000001');assert(held.awaiting);assert(!held.ticket&&!held.message);
 assert(!await availability('1'));
 await assert.rejects(choose(owner,held,'1'));
 const waiting=await specific(employee,11,'000004');
 assert(waiting.awaiting);
 const pending=await specific(web,12,'000003',{transactionDate:null});
 const reviewed=await run(db,admin,{...review,id:pending.id,reference:ref(12),paid:new Date().toISOString()},{env});
 assert(reviewed.row.awaiting);
 const rejected=await specific(web,13,'2',{transactionDate:new Date(0).toISOString()});
 assert.equal(rejected.reason,'before_creation');assert(await availability('2'));
 assert.equal((await stats()).sold,baseline);
 assert.equal((await db.collection('tickets').get()).size,baseline);
 // Exclude two provisional choices as if they were on paper.
 await configure('000001','000002');
 await assert.rejects(R.configure(db,gm,{...start,series:prepare.series},env));
 await R.configure(db,gm,{...start,series:await series()},env);
 const random=await send(employee,14);
 assert.equal(random.ticket,'000002');assert(!await availability('2'));
 await assert.rejects(choose(other,held,'1'));
 await assert.rejects(choose(employee,waiting,'2'));
 await assert.rejects(choose(employee,waiting,'4'));
 assert((await run(db,employee,{op:'one',id:waiting.id},{env})).row.awaiting);
 const lookups=calls;
 assert.equal((await choose(owner,held,'000001')).row.ticket,'000001');
 await R.configure(db,gm,{op:'pause'});
 await configure('000010','000011');
 await R.configure(db,gm,{...start,series:await series()},env);
 const race=await Promise.allSettled([choose(employee,waiting,'10'),choose(web,pending,'000010')]);
 assert.equal(race.filter(v=>v.status==='fulfilled').length,1,JSON.stringify(race));
 const lost=race.findIndex(v=>v.status==='rejected');
 assert.equal(race[lost].reason.safeCode,'number_unavailable_choose_another');
 const recovered=await choose(lost?web:employee,lost?pending:waiting,'11');
 assert.equal(recovered.row.ticket,'000011');assert.match(recovered.row.message,/000011/);
 assert.equal(calls,lookups);
 assert.equal((await stats()).sold,baseline+4);
 await R.configure(db,gm,{op:'pause'});
 await configure('000020','000022');
 await run(db,gm,{...prepare,series:await series()},{env});
 const reserved=await specific(web,16,'000021');
 const delayed=await specific(employee,15,'000020',{transactionDate:null});
 await R.configure(db,gm,{...start,series:await series()},env);
 const later=await run(db,admin,{...review,id:delayed.id,reference:ref(15),paid:new Date().toISOString()},{env});
 assert(later.row.awaiting&&!later.row.ticket);
 const ending=await Promise.all([choose(employee,delayed,'20'),choose(web,reserved,'000021'),send(web,17)]);
 const assigned=ending.map(x=>(x.row||x).ticket);
 assert.deepEqual(assigned.slice().sort(),['000020','000021','000022']);
 assert.equal(assigned[0],'000020');
 assert.equal(assigned[1],'000021');
 assert.equal((await R.lot(db).collection('numberHolds').get()).size,0);
 assert.equal((await R.cfg(db).get()).data().cutoff.toMillis(),first.cutoff.toMillis());
 console.log('Concurrent reservation and reselection, manual hold, random exclusion, cutoff and no repeat lookups passed');
});

test('existing bot routing',async()=>{
 const lib=require('../api/telegram/_lib'),calls=[];
 process.env.TELEGRAM_WEBHOOK_SECRET='fixture';
 lib.telegram=async(method,body)=>calls.push({method,body});
 const hook=require('../api/telegram/webhook');
 const req={method:'POST',headers:{'x-telegram-bot-api-secret-token':'fixture'},body:{message:{chat:{id:101,type:'private'},from:{id:101},text:'/start danmart4'}}};
 const res={status(n){this.code=n;return this},json(v){return v}};
 assert.equal((await hook(req,res)).type,'danmart4');
 assert.equal(calls[0].body.reply_markup.inline_keyboard[0][0].web_app.url,'https://www.tigraylottery.com/danmart4');
 req.body.message.chat.type='group';await hook(req,res);assert.equal(res.code,403);
 req.body.message.text='/start';assert.equal((await hook(req,res)).type,'welcome');
 assert.equal(calls.length,2);
});
