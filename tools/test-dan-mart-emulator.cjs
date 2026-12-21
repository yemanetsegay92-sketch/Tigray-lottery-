'use strict';
process.env.DM4_CBE_ACCOUNT='1000000018013'; // synthetic, never inherit an installed receiver
const {test,after,before}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const projectId='demo-dan-mart';
if(process.env.GCLOUD_PROJECT!==projectId||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||
 process.env.FIREBASE_STORAGE_EMULATOR_HOST!=='127.0.0.1:9199'||process.env.GOOGLE_APPLICATION_CREDENTIALS||
 process.env.FIREBASE_SERVICE_ACCOUNT_JSON||process.env.CHECK_ET_API_KEY)throw Error('Local emulators only');
Object.assign(process.env,{METADATA_SERVER_DETECTION:'none',STORAGE_EMULATOR_HOST:'http://127.0.0.1:9199'});
const {initializeApp,deleteApp}=require('firebase-admin/app');
const app=initializeApp({projectId});
const db=require('firebase-admin/firestore').getFirestore(app);
const {ID,spec,control,ref,binding,deviceActor,ACCOUNT,key}=require('../lib/dan-mart/policy.cjs');
const {dispatch}=require('../lib/dan-mart/api.cjs');
const {service,order}=require('../lib/dan-mart/service.cjs');
const {activationRef}=require('../lib/cbe-auto-activation');
const {paymentClaimRef}=require('../lib/payment-claims');
const {pdf}=require('../tests/yoas/bridge-cases.cjs');
const now=Date.now(),cutoff=now-3600000;
const env={VERCEL_ENV:'production',LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',CHECK_ET_API_KEY:'mock',
 LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(cutoff).toISOString(),LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'a'.repeat(40),
 LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',DAN_MART_ROUND_4_LIVE:'true'};
const keys=Array.from({length:5},()=>crypto.generateKeyPairSync('ed25519'));
const devices=keys.map(({publicKey},i)=>({id:'pc'+(i+1),publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64'),
  enabled:true,routes:i===0?{collector:key(1)}:i===1?{telegram:key(2)}:i===2?{whatsapp:key(3)}:i===3?{imo:key(4)}:{}}));
const cfg={administrator:'admin',employees:Array.from({length:8},(_,i)=>'user'+i),devices,
 active:true,installationAccepted:true,verifiedBinding:binding(devices[0]),verifiedAtMs:cutoff-60000,startMs:cutoff};
const employee={uid:'user0'},admin={uid:'admin'};
const signed=(i,p)=>{
 const at=Date.now(),device=devices[i].id,channel=Object.keys(devices[i].routes)[0],
   payload={channel,account:devices[i].routes[channel],...p};
 const signature=crypto.sign(null,Buffer.from(JSON.stringify([ID,device,at,payload])),keys[i].privateKey).toString('base64');
 return {device,at,payload,signature};
};
const [collector,tg,wa,imo]=[0,1,2,3].map(i=>deviceActor(cfg,signed(i,{})));
const l=db.collection('lotteries').doc(ID);
const other=db.collection('lotteries').doc('other');
const reference=i=>'FT'+String(i).padStart(10,'1');
const image=(i,amount=2500)=>pdf(reference(i),amount).toString('base64');
const payment=(i,values={})=>({reference:reference(i),event:key('sms',i),cents:250000,tail:ACCOUNT.number.slice(-4),
  currency:'ETB',holder:ACCOUNT.holderName,receiver:ACCOUNT.number,bankReceipt:true,state:'completed',paidMs:now,...values});
const official=(i,v={})=>({verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',
  currency:'ETB',status:'completed',amount:2500,receiverName:ACCOUNT.holderName,reportedTransactionNumber:reference(i),
  transactionDate:new Date(now).toISOString(),providerDuplicate:false,providerCbeAccountCheck:true,
  strictReceiverMatchRequested:true,providerReceiverCheck:'match',providerCheckStatus:'pass',
  providerAmountCheck:'match',receiverAccountStatus:'exact_match',...v});
const msg=(i,data)=>({route:key('chat',i),message:'m'+i,sentMs:now,...data});
const orderMsg=i=>msg(i,{text:'Name: Demo Guest, 0700000000',bytes:image(i)});
const calls=[];
const deps={env,verify:async input=>{
 calls.push(input);
 assert.equal(input.accountNumber,ACCOUNT.number);
 assert.equal(input.expectedAmount,2500);
 const n=Number(input.receiptFile.buffer.toString().match(/FT11111111(\d\d)/)[1]);
 return official(n);
}};
const svc=service(db,deps);
before(async()=>{
 await control(db).create(cfg);
 await other.create({price:10,status:'active',paymentAccounts:[{bank:'example'}]});
 await l.create(spec());
 await activationRef(db,ID).create({enabled:true,account:ACCOUNT.number,holderKey:ACCOUNT.holderName,version:1});
});
after(async()=>{await deleteApp(app);});
test('inactive, installation, cutover, exact receiver, key, channel, timestamp and roles fail closed',async()=>{
 const p=orderMsg(21);
 assert.throws(()=>deviceActor(cfg,{...signed(1,p),device:'pc2',payload:{...p,channel:'imo'}}));
 assert.throws(()=>deviceActor(cfg,signed(1,p),Date.now()+120000));
 await assert.rejects(svc.receive(employee,p),/inactive/);
 await l.update({status:'active'});
 await assert.rejects(service(db,{env:{...env,DAN_MART_ROUND_4_LIVE:'false'}}).receive(employee,p),/inactive/);
 for(const edit of [{verifiedBinding:'wrong'},{installationAccepted:false},{startMs:now+3600000},{active:false}]){
   await control(db).update(edit);await assert.rejects(svc.receive(employee,p),/inactive/);await control(db).set(cfg);
 }
 for(const override of [{number:'1000000008013'},{holderName:'OTHER'},{bank:'BOA'}]){
   await l.update({paymentAccounts:[{...ACCOUNT,...override}]});
   await assert.rejects(svc.receive(employee,p),/inactive/);
 }
 await l.update({paymentAccounts:[ACCOUNT]});
 await assert.rejects(dispatch(db,{uid:'outsider'},{op:'list'}));
 await assert.rejects(dispatch(db,employee,{op:'credit',...payment(21)}));
 await assert.rejects(dispatch(db,wa,{op:'credit',...payment(21)}));
 await assert.rejects(dispatch(db,employee,{op:'reject'}));
 assert.equal(calls.length,0);
});
test('HTTP boundary validates tenant, MFA, membership and station signatures, even for a read',async()=>{
 const {handle}=require('../lib/dan-mart/api.cjs');
 const policy=db.collection('securityConfiguration').doc('adminAuth');
 await policy.create({tenantId:'staff',publicAdminRecoveryBlocked:true});
 const auth={tenantManager:()=>({authForTenant:tenant=>({verifyIdToken:async(token,revoked)=>{
    assert.equal(tenant,'staff');assert.equal(revoked,true);
    // The verifier takes its clock sample before reading the tenant policy.
    return {uid:token==='other'?'outsider':'user0',auth_time:Math.floor(Date.now()/1000)-10,
      firebase:{tenant,sign_in_second_factor:token==='no-factor'?null:'totp'}};
 }})})};
 async function request(token,body={payload:{op:'list'}}){
    const res={status(n){this.n=n;return this;},json(data){this.data=data;}};
    await handle(db,auth,token,{lotteryId:ID,...body},res);return res;
 }
 assert.equal((await request('no-factor')).n,403);
 assert.equal((await request('other')).n,403);
 const employeeView=await request('valid');
 assert.equal(employeeView.data.role,'employee');assert.equal(employeeView.data.enabled,false);
 assert.equal((await request('',signed(1,{op:'list'}))).n,403);
 assert.equal((await request('',{...signed(0,{op:'heartbeat'}),signature:'invalid'})).n,403);
 assert.equal((await request('',signed(0,{op:'heartbeat',online:true}))).n,200);
 assert.equal((await request('valid',{lotteryId:'other'})).n,400);
});
test('public receipt policy, upload, wallet and customer request are blocked',async()=>{
 const create=require('../api/customer/create-request');
 for(const action of ['','authorize-receipt-upload','purchase-evidence-policy','wallet-purchase']){
  for(const lotteryId of [ID,' '+ID+' ','/'+ID+'/',ID+'//']){
   const res={setHeader(){},status(v){this.code=v;return this;},json(){}};
   await create({method:'POST',body:{action,lotteryId},headers:{}},res);assert.equal(res.code,403);
  }
 }
});
test('separate and combined messages on three channels, original proof, private storage, permanent claim',async()=>{
 for(const i of [21,22,23])await svc.credit(collector,payment(i));
 const a=await svc.receive(wa,msg(21,{bytes:image(21)}));
 const b=await svc.receive(imo,msg(21,{text:'ስመይ ሓጎስ ፈተና ፣ 0700000002'}));
 assert.notEqual(a.id,b.id);assert.equal(a.state,'incomplete');
 assert.equal((await svc.receive(wa,msg(21,{message:'b',text:'Demo Guest'}))).state,'incomplete');
 assert.equal((await svc.receive(imo,msg(21,{message:'c',bytes:image(22)}))).state,'approved');
 assert.equal((await svc.receive(wa,msg(21,{message:'c',text:'+251 70 000 0000'}))).state,'approved');
 const c=await svc.receive(tg,msg(21,{fields:{names:['Demo Guest'],phones:['0700000000'],flags:[]},bytes:image(23)}));
 assert.equal(c.state,'approved');
 assert.equal((await order(db,b.id).get()).data().names[0],'ሓጎስ ፈተና');
 const proof=await dispatch(db,employee,{op:'proof',id:a.id},deps);
 assert.equal(proof.bytes,image(21));
 assert.equal((await paymentClaimRef(db,reference(21)).get()).data().requestId,a.id);
 const replay=await service(db,deps).receive(wa,msg(21,{bytes:image(21)}));assert.equal(replay.id,a.id);
 assert.equal((await svc.receive(employee,orderMsg(21))).state,'review');
 assert.equal(calls.length,0);
});
test('partial SMS falls back once, conflicts and under/overpayments are held, duplicate Check.et refused',async()=>{
 await svc.credit(collector,payment(24,{receiver:'',holder:'',state:'receipt'}));
 const m={...orderMsg(24),message:'m24',route:key('chat',21)};
 const r=await svc.receive(wa,m);
 assert.equal(r.state,'approved');
 assert.equal((await order(db,r.id).get()).data().method,'checket');
 await svc.receive(wa,m);assert.equal(calls.length,1);
 await svc.credit(collector,payment(25,{holder:'OTHER'}));
 assert.equal((await svc.receive(tg,orderMsg(25))).state,'review');
 for(const [i,amount] of [[26,2499.99],[27,5000],[28,2500.01]]){
  assert.equal((await svc.receive(employee,{...orderMsg(i),bytes:image(i,amount)})).state,'review');
 }
 assert.equal(calls.length,1);
 for(const [i,v] of [[29,{providerDuplicate:true}],[30,{amount:2500.001}],[31,{reportedTransactionNumber:reference(45)}],
 [32,{receiverName:'OTHER'}],[33,{strictReceiverMatchRequested:false}],[34,{transactionDate:new Date(cutoff-1).toISOString()}]]){
   const x=await service(db,{env,verify:async()=>official(i,v)}).receive(employee,orderMsg(i));
   assert.equal(x.state,'review');assert.equal((await paymentClaimRef(db,reference(i)).get()).exists,false);
 }
});
test('uncertain outcome, racing SMS conflict and post-approval discrepancy never cause reissue',async()=>{
 let count=0;
 const w=service(db,{env,verify:async()=>{count++;throw Error('lost');}});
 await w.receive(employee,orderMsg(35));await w.receive(employee,orderMsg(35));assert.equal(count,1);
 const x=await service(db,{env,verify:async()=>{await svc.credit(collector,payment(36,{cents:1}));return official(36);}})
    .receive(employee,orderMsg(36));
 assert.equal(x.state,'review');
 await svc.credit(collector,payment(24,{conflict:true}));
 const {requestId}= (await paymentClaimRef(db,reference(24)).get()).data();
 assert.equal((await order(db,requestId).get()).data().alert,'bank_conflict');
});
test('manual employee submission and explicit unresolved message queue, versioned admin decision',async()=>{
 const p={...orderMsg(37),op:'manual'};
 const x=await dispatch(db,employee,p,deps);
 assert.equal(x.state,'approved');
 await dispatch(db,wa,{op:'gap',problem:'media',message:'gap1'},deps);
 await dispatch(db,wa,{op:'heartbeat',unread:5,online:true},deps);
 const view=await dispatch(db,admin,{op:'list'},deps);
 assert.equal(view.sources.find(s=>s.channel==='whatsapp').unread,5);
 const gap=view.gaps.find(g=>g.channel==='whatsapp'&&g.problem==='media');
 assert.ok(gap);
 assert.ok(view.gaps.some(g=>g.channel==='collector'&&g.problem.endsWith(reference(25))));
 const row=view.rows.find(r=>r.state==='review');
 const cmd={op:'reject',id:row.id,at:row.at,note:'Fictional review'};
 await assert.rejects(dispatch(db,employee,cmd,deps));
 await dispatch(db,admin,cmd,deps);
 await assert.rejects(dispatch(db,admin,cmd,deps));
 await dispatch(db,admin,{op:'resolve-gap',id:gap.id,at:gap.at,note:'Checked source'},deps);
 const pending=(await dispatch(db,employee,{op:'list'},deps)).gaps;
 assert.equal(pending.some(g=>g.id===gap.id),false);
 assert.ok(pending.some(g=>g.channel==='collector'));
});
test('dedicated Telegram webhook to encrypted queue to station to stored proof, without Test 222 routing',async()=>{
 const {receive,telegramEnv}=require('../lib/dan-mart/telegram.cjs');
 const env2={...env,DM4_TELEGRAM_ENABLED:'true',DM4_TELEGRAM_OWNER_ID:'101',DM4_TELEGRAM_CHAT_IDS:'202',
  TELEGRAM_ADMIN_WEBHOOK_SECRET:'test',DM4_TELEGRAM_QUEUE_KEY_HEX:key('desk'),DM4_TELEGRAM_DEVICE_SHA256:key('pc')};
 const cfg2=require('../lib/yoas/settings.cjs').settings(telegramEnv(env2));
 const q=require('../lib/yoas/queue.cjs').queue(db,cfg2);
 const source={adminDb:()=>db,api:{connection:async id=>({id,user:{id:101},is_enabled:true}),
  download:async()=>Buffer.from(image(38),'base64')}};
 const deliver=(i,body)=>receive({business_message:{chat:{id:202,type:'private'},business_connection_id:'demo',
   from:{id:202,is_bot:false},message_id:i,date:Math.floor(now/1000)+i,...body}},source,env2);
 await svc.credit(collector,payment(38));
 assert.ok(await deliver(1,{text:'0700000000'}));
 assert.ok(await deliver(2,{document:{mime_type:'application/pdf',file_id:'synthetic'}}));
 assert.ok(await deliver(3,{text:'Demo Guest'}));
 const events=[],relay=require('./dan-mart/relay.cjs');
 for(let i=0;i<3;i++)assert.ok(await relay.telegram(x=>q.handle(x),{enqueue:(ch,p)=>events.push(p)}));
 assert.equal((await q.handle({op:'next'})).item,null);
 for(const e of events)await svc.receive(tg,e);
 assert.equal((await paymentClaimRef(db,reference(38)).get()).exists,true);
 assert.equal(await receive({business_message:{chat:{id:303}}},source,env2),false);
});
test('a masked SMS cannot approve, and a partial identity goes to review',async()=>{
 await svc.credit(collector,payment(39,{receiver:'',holder:'',state:'receipt',bankReceipt:false}));
 const x=await svc.receive(imo,{...orderMsg(39),stable:false});
 assert.equal(x.state,'review');assert.equal((await paymentClaimRef(db,reference(39)).get()).exists,false);
});
test('staff appends only missing fields to a specific thread, stale corrections blocked and interrupted source visible',async()=>{
 await svc.credit(collector,payment(51));
 const r=await svc.receive(wa,msg(51,{bytes:image(51),text:'Demo Guest'}));
 const row=(await order(db,r.id).get()).data();
 const command={op:'complete',id:r.id,message:'staff-one',text:'Phone: 0700000000',at:row.updatedAt.toMillis()};
 await assert.rejects(dispatch(db,employee,{...command,text:'Name: Other Person'},deps),/already_present/);
 await assert.rejects(dispatch(db,employee,{...command,at:command.at-1},deps),/thread_changed/);
 const done=await dispatch(db,employee,command,deps);
 assert.equal(done.state,'approved');assert.equal(done.id,r.id);
 assert.equal((await order(db,r.id).get()).data().channel,'whatsapp');
 await dispatch(db,wa,{op:'heartbeat',online:false},deps);
 assert.ok((await dispatch(db,employee,{op:'list'},deps)).gaps.some(g=>g.problem==='disconnect'));
});
test('per-thread unread alerts survive reader restarts and never mix channels',async()=>{
 const badge={op:'gap',problem:'unread',message:'first',count:2,position:3,stable:true,route:key('unread',1)};
 for(const a of [wa,imo])for(const r of [1,2])await dispatch(db,a,{...badge,route:key('unread',r)},deps);
 await dispatch(db,wa,{...badge,position:2,message:'reloaded',count:4},deps);
 const inbox=(await dispatch(db,employee,{op:'list'},deps)).gaps.filter(g=>g.problem==='unread');
 assert.equal(inbox.length,4);assert.equal(new Set(inbox.map(x=>x.thread)).size,4);
 const item=inbox.find(g=>g.count===4);
 assert.equal(item.thread,key('whatsapp',wa.account,badge.route).slice(0,12));
 await dispatch(db,admin,{op:'resolve-gap',id:item.id,at:item.at,note:'Inspected fixture'},deps);
 await dispatch(db,wa,{...badge,message:'reloaded',count:4},deps);
 assert.equal((await dispatch(db,employee,{op:'list'},deps)).gaps.filter(g=>g.problem==='unread').length,3);
});
test('review-first receipt retains the same conversation until the customer details arrive',async()=>{
 const a=await svc.receive(imo,msg(71,{bytes:image(71,5000)}));
 const b=await svc.receive(imo,msg(71,{message:'other',text:'Demo Guest, 0700000000'}));
 assert.equal(a.id,b.id);assert.equal(b.state,'review');
 const row=(await order(db,b.id).get()).data();
 assert.equal(row.cents,500000);assert.deepEqual(row.missing,[]);
 assert.equal((await paymentClaimRef(db,reference(71)).get()).exists,false);
});
test('parallel verified purchases and replays across workers share a single stock and permanent claims',async()=>{
 const rows=[];
 for(let i=40;i<46;i++){
  await svc.credit(collector,payment(i));
  const payload=orderMsg(i);
  // Stand in for a worker interrupted immediately after writing the durable unsubmitted row.
  const id='dm4_'+key('concurrent',i);
  const bytes=Buffer.from(payload.bytes,'base64'),digest=require('../lib/dan-mart/policy.cjs').sha(bytes);
  const proof={digest,proofMime:'application/pdf',proofBytes:bytes.length,proofPath:'payment-proofs/'+ID+'/'+digest+'.pdf'};
  await require('../lib/dan-mart/intake.cjs').store(bytes,proof);
  await ref(db,'Proofs',digest).create({id});
  await ref(db,'References',key(reference(i))).create({id});
  await order(db,id).create({id,channel:'telegram',route:key(i),flags:[],missing:[],names:['Demo Guest'],
    phones:['0700000000'],createdAt:new Date(),first:now,state:'unsubmitted',reference:reference(i),cents:250000,...proof});
  rows.push(id);
 }
 const before=(await l.get()).data().nextTicketNumber;
 const results=await Promise.all([...rows,rows[0],rows[0]].map(id=>service(db,deps).settle(admin,id)));
 assert.ok(results.every(r=>r.state==='approved'));
 const issued=(await db.collection('tickets').get()).docs.map(s=>s.data());
 assert.equal(issued.length,before-1+rows.length);assert.equal(new Set(issued.map(t=>t.number)).size,issued.length);
 assert.ok(issued.every(t=>t.number>=1&&t.number<=100000&&t.label===String(t.number).padStart(6,'0')));
 assert.equal((await db.collection('paymentClaims').get()).size,issued.length);
 assert.deepEqual((await other.get()).data(),{price:10,status:'active',paymentAccounts:[{bank:'example'}]});
 assert.ok((await db.collection('dm4Audit').get()).size>issued.length*2);
});
if(process.env.DM4_TEST_COLLECTOR)test('isolated Chrome collector, signed relay, 14 new Telegram senders, SMS-first, fallback and replay',async()=>{
 await require('./dan-mart/telegram-acceptance.cjs')({db,env,keys,cfg,deps:{...deps},collectorPath:process.env.DM4_TEST_COLLECTOR});
});
test('server-only collections and reserved lottery reject browser writes',async()=>{
 const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
 const {doc,setDoc,getDoc,updateDoc}=require('firebase/firestore');
 const sandbox=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8080}});
 try{
   await db.collection('users').doc('leader').set({role:'generalAdmin'});
   const gm=sandbox.authenticatedContext('leader').firestore(),anon=sandbox.unauthenticatedContext().firestore();
   for(const collection of ['dm4Control','dm4Orders','dm4Audit','dm4Credits','dm4Slots','dm4Evidence','paymentClaims']){
     await assertFails(setDoc(doc(gm,collection,ID),{fake:true}));
     await assertFails(getDoc(doc(anon,collection,ID)));
   }
   await assertFails(updateDoc(doc(gm,'lotteries',ID),{price:100}));
   await assertFails(setDoc(doc(anon,'ticketRequests','fake'),{lotteryId:ID}));
 }finally{await sandbox.cleanup();}
});
