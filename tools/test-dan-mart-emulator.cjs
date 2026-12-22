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
const keys=Array.from({length:4},()=>crypto.generateKeyPairSync('ed25519'));
const devices=keys.map(({publicKey},i)=>({id:'pc'+(i+1),publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64'),
  enabled:true,routes:i===0?{collector:key(1)}:i===1?{telegram:key(2)}:i===2?{whatsapp:key(3)}:i===3?{imo:key(4)}:{}}));
const cfg={administrator:'admin',assignments:{user0:'whatsapp',user1:'telegram',user2:'imo'},employees:Array.from({length:3},(_,i)=>'user'+i),devices,
 active:true,installationAccepted:true,verifiedBinding:binding(devices[0]),verifiedAtMs:cutoff-60000,startMs:cutoff};
const employee={uid:'user0'},admin={uid:'admin'};
const signed=(i,p)=>{
 const at=Date.now(),device=devices[i].id,channel=Object.keys(devices[i].routes)[0],
   payload={channel,account:devices[i].routes[channel],...p};
 const signature=crypto.sign(null,Buffer.from(JSON.stringify([ID,device,at,payload])),keys[i].privateKey).toString('base64');
 return {device,at,payload,signature};
};
const [collector,tg,wa,imo]=[0,1,2,3].map(i=>deviceActor(cfg,signed(i,{})));
const l=db.collection('dm4Lotteries').doc(ID);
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
test('HTTP boundary validates isolated tenant, password, membership and station signatures, even for a read',async()=>{
 const {handle}=require('../lib/dan-mart/api.cjs');
 const policy=db.collection('securityConfiguration').doc('adminAuth');
 await policy.create({tenantId:'general',publicAdminRecoveryBlocked:true});
 await db.collection('securityConfiguration').doc('dm4Auth').create({tenantId:'staff'});
 const auth={tenantManager:()=>({authForTenant:tenant=>({verifyIdToken:async(token,revoked)=>{
    assert.equal(tenant,'staff');assert.equal(revoked,true);
    // The verifier takes its clock sample before reading the tenant policy.
    return {uid:token==='other'?'outsider':'user0',auth_time:Math.floor(Date.now()/1000)-10,
      email_verified:true,firebase:{tenant,sign_in_provider:token==='wrong-provider'?'custom':'password'}};
 }})})};
 async function request(token,body={payload:{op:'list'}}){
    const res={status(n){this.n=n;return this;},json(data){this.data=data;}};
    await handle(db,auth,token,{lotteryId:ID,...body},res);return res;
 }
 assert.equal((await request('wrong-provider')).n,403);
 assert.equal((await request('other')).n,403);
 const employeeView=await request('valid');
 assert.equal(employeeView.n,403); // password identities no longer grant operator access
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
 assert.ok(pending.every(g=>g.channel==='whatsapp'));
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
 assert.equal(inbox.length,2);assert.equal(new Set(inbox.map(x=>x.thread)).size,2);
 const item=inbox.find(g=>g.count===4);
 assert.equal(item.thread,key('whatsapp',wa.account,badge.route).slice(0,12));
 await dispatch(db,admin,{op:'resolve-gap',id:item.id,at:item.at,note:'Inspected fixture'},deps);
 await dispatch(db,wa,{...badge,message:'reloaded',count:4},deps);
 assert.equal((await dispatch(db,employee,{op:'list'},deps)).gaps.filter(g=>g.problem==='unread').length,1);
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
 const issued=(await db.collection('dm4Tickets').get()).docs.map(s=>s.data());
 assert.equal(issued.length,before-1+rows.length);assert.equal(new Set(issued.map(t=>t.number)).size,issued.length);
 assert.ok(issued.every(t=>t.number>=1&&t.label===String(t.number).padStart(6,'0')));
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
   const {onSnapshot}=require('firebase/firestore');
   const scoped=(uid,tenant='staff')=>sandbox.authenticatedContext(uid,{email_verified:true,auth_time:Math.floor(Date.now()/1000),firebase:{tenant,sign_in_provider:'password'}}).firestore();
   await assertFails(getDoc(doc(scoped('user0','general'),'dm4Signals','whatsapp')));
   const operator=scoped('user0');
   await assertFails(getDoc(doc(operator,'dm4Signals','telegram')));
   await assertFails(getDoc(doc(scoped('support'),'dm4Signals','admin')));
   await assertFails(getDoc(doc(operator,'dm4Orders','hidden')));
   await assertFails(getDoc(doc(operator,'dm4Signals','whatsapp')));
   const marker=doc(scoped('admin'),'dm4Signals','whatsapp');
   const first=(await getDoc(marker)).data().revision;
   const second=doc(scoped('admin'),'dm4Signals','admin');
   const adminFirst=(await getDoc(second)).data().revision;
   const changed=(d,old)=>new Promise((ok,no)=>{
     const timer=setTimeout(()=>{stop();no(Error('No live update'));},8000);
     const stop=onSnapshot(d,v=>{if(v.data()?.revision!==old){clearTimeout(timer);stop();ok();}},no);
   });
   const live=Promise.all([changed(marker,first),changed(second,adminFirst)]);
   await dispatch(db,wa,{op:'gap',problem:'media',message:'live-check'});
   await live;
   const gm=sandbox.authenticatedContext('leader').firestore(),anon=sandbox.unauthenticatedContext().firestore();
   for(const collection of ['dm4Control','dm4Orders','dm4Audit','dm4Credits','dm4Slots','dm4Evidence','paymentClaims']){
     await assertFails(setDoc(doc(gm,collection,ID),{fake:true}));
     await assertFails(getDoc(doc(anon,collection,ID)));
   }
   for(const name of ['dm4Lotteries','dm4Sales','dm4Tickets','dm4SaleAudit']){
     await assertFails(getDoc(doc(anon,name,ID)));await assertFails(getDoc(doc(operator,name,ID)));
   }
   assert.equal((await db.collection('lotteries').doc(ID).get()).exists,false);
   await assertFails(updateDoc(doc(gm,'lotteries',ID),{price:100}));
   await assertFails(setDoc(doc(anon,'ticketRequests','fake'),{lotteryId:ID}));
 }finally{await sandbox.cleanup();}
});
test('BOA debit and CBE receipt with different IDs remain separate, unclaimed and in review',async()=>{
 const prior=calls.length;
 await svc.credit(collector,payment(87));
 const b=Buffer.alloc(512,19);Buffer.from('89504e470d0a1a0a','hex').copy(b);
 const isolated=service(db,{...deps,recognizeImage:async()=>('Reference '+reference(88)+'\nETB 2,500.00 debited')});
 const outcome=await isolated.receive(tg,msg(88,{text:'Name: Demo Test, 0700000000',bytes:b.toString('base64')}));
 assert.equal(outcome.state,'review');
 const row=(await order(db,outcome.id).get()).data();
 assert.equal(row.cents,250000);assert.equal(row.senderReference,reference(88));
 assert.equal(row.alert,'sender_receiver_reconciliation');assert.equal(calls.length,prior);
 await assert.rejects(dispatch(db,employee,{op:'bank-review'}));
 const review=await dispatch(db,admin,{op:'bank-review'});
 assert(review.senders.some(r=>r.reference===reference(88)));
 assert(review.credits.some(r=>r.reference===reference(87)));
 for(const ref of [reference(87),reference(88)])assert.equal((await paymentClaimRef(db,ref).get()).exists,false);
});
test('administrator bank reconciliation checks both references and single issuance across concurrent retries',async()=>{
 const row=(await db.collection('dm4Orders').where('senderReference','==',reference(88)).get()).docs[0].data();
 const base={id:row.id,at:row.updatedAt.toMillis(),senderReference:reference(88),receiverReference:reference(87)};
 const match={op:'match-bank',...base};
 const call=(a,p,d=deps)=>dispatch(db,a,p,d);
 await assert.rejects(call(employee,match));
 await assert.rejects(call(admin,match,{...deps,env:{}}));
 await assert.rejects(call(admin,{...match,receiverReference:reference(99)}));
 await assert.rejects(call(admin,{...match,senderReference:reference(86)}));
 const evidence=ref(db,'Evidence',row.id);
 await evidence.create({verification:{receiverAccountStatus:'masked_suffix_mismatch'}});
 await assert.rejects(call(admin,match),/provider_conflict/);
 await evidence.delete();
 const v=await call(admin,match);
 const proposal={op:'approve-bank',...base,amount:2500,currency:'ETB',account:ACCOUNT.number,holder:ACCOUNT.holderName,
   paidMs:now,version:v.version,confirmed:true,note:'Fictional incoming credit verified on independent statement'};
 for(const change of [{note:''},{confirmed:false},{account:'2000000018013'},{amount:2499},{paidMs:now-1000},{version:'stale'},{holder:'Another shop'},{at:0}]){
   await assert.rejects(call(admin,{...proposal,...change}));
 }
 await assert.rejects(call(employee,proposal));
 await assert.rejects(call(admin,proposal,{...deps,read:async()=>({buffer:Buffer.from('changed')})}));
 const start=(await l.get()).data().nextTicketNumber;
 const both=await Promise.allSettled([call(admin,proposal),call(admin,proposal)]);
 assert.equal(both.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(both));
 await assert.rejects(call(admin,proposal));
 const latest=(await order(db,row.id).get()).data();
 assert.equal(latest.method,'manual_bank');assert.equal(latest.bankReview.reviewer,admin.uid);
 assert.equal((await l.get()).data().nextTicketNumber,start+1);
 assert.equal((await ref(db,'Credits',key(reference(87))).get()).data().consumedBy,row.id);
 for(const value of [87,88])assert.equal((await paymentClaimRef(db,reference(value)).get()).data().requestId,row.id);
 assert((await call({uid:'user1'},{op:'draft',id:row.id})).draft.includes(latest.ticket));
 await assert.rejects(call(employee,{op:'draft',id:row.id}));
 const sale=(await ref(db,'Sales',row.id).get()).data();
 assert.equal(sale.originalCustomerReference,reference(88));assert.equal(sale.receiverReference,reference(87));
 assert.equal(sale.reviewedBy,admin.uid);
 assert((await db.collection('dm4Audit').where('action','==','manual_bank_approved').get()).size===1);
});
test('No-FT and failed V2 credits stay manual, reserve the independent trace and absorb a late FT exactly once',async()=>{
 const code=()=>('YOAS-'+crypto.randomUUID()).toUpperCase();
 const credit=(i,internalReference=code())=>payment(i,{reference:'',internalReference,receiver:'',holder:'',state:'pending',paidMs:null,
   bankReceipt:false,sourceKind:'v2',pendingReason:'v2_pending',smsHash:key('SMS',i)});
 const call=(p,a=admin)=>dispatch(db,a,p,deps);
 async function request(i,c){
   const bytes=Buffer.alloc(512,i);Buffer.from('89504e470d0a1a0a','hex').copy(bytes);
   const isolated=service(db,{...deps,recognizeImage:async()=>('Reference '+reference(i)+'\nETB 2,500.00 debited')});
   const out=await isolated.receive(tg,msg(i,{text:'Name: Sample Name, 0700000000',bytes:bytes.toString('base64')}));
   const r=(await order(db,out.id).get()).data();
   assert.equal(r.state,'review');
   const match={op:'match-bank',id:out.id,at:r.updatedAt.toMillis(),receiverReference:c.internalReference,senderReference:reference(i)};
   const v=await call(match);assert.equal(v.needsTrace,true);
   return {...match,op:'approve-bank',amount:2500,currency:'ETB',account:ACCOUNT.number,holder:ACCOUNT.holderName,
     paidMs:now,version:v.version,confirmed:true,originalChecked:true,statementTrace:'AB-2026-991121',note:'Fictional bank journal and original SMS checked independently'};
 }
 const a=credit(501),b=credit(502),c=credit(503);
 const record=v=>ref(db,'Credits',key(v.internalReference));
 for(const v of [a,b,c,a])await svc.credit(collector,v);
 assert.equal((await db.collection('dm4Credits').where('event','==',a.event).get()).size,1);
 assert(!(await record(a).get()).data().receiverReference);
 const proposal=await request(201,a);
 for(const patch of [{statementTrace:''},{originalChecked:false},{account:'1111111118013'},{confirmed:false},{amount:10}]){
   await assert.rejects(call({...proposal,...patch}));
 }
 await assert.rejects(call(proposal,employee));
 const responses=await Promise.allSettled([call(proposal),call(proposal)]);
 assert.equal(responses.filter(x=>x.status==='fulfilled').length,1,responses.map(r=>r.reason?.message).join(', '));
 const row=(await order(db,proposal.id).get()).data();
 assert.equal(row.receiverReference,'');assert.equal(row.internalReference,a.internalReference);
 await assert.rejects(call(await request(202,b)),/statement_already_used/);
 const incoming=payment(501,{internalReference:a.internalReference,smsHash:a.smsHash});
 await svc.credit(collector,incoming);await svc.credit(collector,incoming);await svc.credit(collector,a);
 const after=(await record(a).get()).data();assert(!after.conflict);
 assert.equal((await call({op:'history-report',search:reference(501)})).total,1);
 assert.equal(after.receiverReference,reference(501));assert.equal(after.consumedBy,proposal.id);
 for(const v of [a.internalReference,reference(501),reference(201)])assert.equal((await paymentClaimRef(db,v).get()).data().requestId,proposal.id);
 assert.equal((await db.collection('dm4Credits').where('event','==',a.event).get()).size,1);
 assert.equal((await order(db,proposal.id).get()).data().ticket,row.ticket);
 assert.equal((await ref(db,'Sales',proposal.id).get()).data().receiverReference,reference(501));
 const attach={op:'attach-ft',internalReference:b.internalReference,version:(await record(b).get()).data().hash,reference:reference(501),confirmed:true,note:'Independent verified bank transaction identifier'};
 await assert.rejects(call(attach),/bank_reference_conflict/);
 await assert.rejects(call(attach,employee));
 await call({...attach,reference:reference(502)});
 await assert.rejects(call({...attach,reference:reference(504)}));
 assert.equal((await record(b).get()).data().receiverReference,reference(502));
 await svc.credit(collector,payment(503,{internalReference:c.internalReference,smsHash:c.smsHash}));
 const auto=await svc.receive(wa,orderMsg(503));assert.equal(auto.state,'approved');
 assert.equal((await paymentClaimRef(db,c.internalReference).get()).data().requestId,auto.id);
 assert.equal((await record(c).get()).data().consumedBy,auto.id);
 const collision=credit(504);
 await svc.credit(collector,collision);
 assert.equal((await svc.credit(collector,{...collision,reference:reference(503)})).state,'conflict');
 assert((await record(collision).get()).data().conflict);
 assert((await record(c).get()).data().conflict);
 const mismatch=credit(505);mismatch.holder='Wrong recipient';
 assert.equal((await svc.credit(collector,mismatch)).state,'conflict');
});
test('four independent operators, scoped corrections, optional diagnostics and additional staff',async()=>{
 const t={uid:'user1'},support={uid:'support'},call=(a,p)=>dispatch(db,a,p,deps);
 const waView=await call(employee,{op:'list'}),tgView=await call(t,{op:'list'});
 assert(waView.rows.length&&waView.rows.every(r=>r.channel==='whatsapp'));
 assert(tgView.rows.length&&tgView.rows.every(r=>r.channel==='telegram'));
 assert.equal(waView.sources.length,1);
 const ticket=tgView.rows.find(r=>r.ticket).ticket;
 assert.equal((await call(t,{op:'list',search:ticket})).rows.length,1);
 assert.equal((await call(employee,{op:'list',search:ticket})).rows.length,0);
 assert.equal((await call(admin,{op:'history-report',search:ticket})).total,1);
 const id=tgView.rows.find(r=>r.state==='approved'&&!r.alert).id;
 for(const op of ['draft','proof','correct','complete'])await assert.rejects(call(employee,{op,id}));
 assert((await call(t,{op:'draft',id})).draft.includes('Ticket'));
 await assert.rejects(call(employee,{op:'gap',source:'imo',problem:'media',message:'demo'}));
 const row=await svc.receive(wa,msg(92,{text:'Demo Guest'}));
 const data=(await order(db,row.id).get()).data();
 const fix={op:'correct',id:row.id,name:'Selam Guest',phone:'0700000001',at:data.updatedAt.toMillis(),note:'test only'};
 await assert.rejects(call(t,fix));await call(employee,fix);
 assert.equal((await order(db,row.id).get()).data().names[0],fix.name);
 assert.equal((await control(db).get()).data().devices.length,4);
 await control(db).update({support:support.uid});
 await assert.rejects(call(support,{op:'diagnostics'}));
 await assert.rejects(call(employee,{op:'grant-support',minutes:15,reason:'test only'}));
 await call(admin,{op:'grant-support',minutes:15,reason:'test only'});
 const health=await call(support,{op:'diagnostics'});
 assert.deepEqual(Object.keys(health.health[0]),['channel','online','at']);
 for(const op of ['list','proof','staff','bank-review','history-report','draft'])await assert.rejects(call(support,{op,id}));
 await call(admin,{op:'revoke-support'});await assert.rejects(call(support,{op:'diagnostics'}));
 await call(admin,{op:'grant-support',minutes:1,reason:'test only'});
 await control(db).update({'grant.until':Date.now()-1});await assert.rejects(call(support,{op:'diagnostics'}));
 assert((await db.collection('dm4Audit').where('action','==','access_support').get()).size===1);
 await assert.rejects(call(t,{op:'create-employee',channel:'telegram'}));
});
test('history honors administrator, date, exact original label, claims, draw eligibility and concurrent writers',async()=>{
 const row={name:'ሓጎስ ፈተና',phone:'+251700000003',ticket:'0000001234567890123456789',reference:'HIST-ABC',saleDate:'2026-02-28'};
 const save=(who,...rows)=>dispatch(db,who,{op:'history-import',rows});
 await assert.rejects(save(employee,row));
 await assert.rejects(save(collector,row));
 await assert.rejects(dispatch(db,employee,{op:'history-report'}));
 await assert.rejects(save(admin,{...row,saleDate:'2026-02-30'}));
 await assert.rejects(save(admin,{...row,reference:reference(40)}));
 const start=(await l.get()).data();
 const id=ID+'_1234567890123456789';
 const result=await Promise.allSettled([save(admin,row),save(admin,{...row,reference:'OTHER'})]);
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
 const one=(await db.collection('dm4Tickets').doc(id).get()).data();
 assert.equal((await dispatch(db,admin,{op:'history-report',search:'ሓጎስ'})).total>=1,true);
 assert.equal((await dispatch(db,admin,{op:'history-report',search:row.ticket})).rows[0].ticket,row.ticket);
 assert.equal(one.label,row.ticket);assert.equal(one.importedBy,admin.uid);
 assert.equal(one.drawEligible,true);assert(one.importedAt.toMillis()>0);
 const a=(await db.collection('dm4Sales').doc(one.requestId).get()).data();
 assert.equal(a.status,'approved');assert.equal(a.saleDate,row.saleDate);
 const {expandApprovedTicketRows}=await import('../admin/js/ticketRows.mjs');
 assert.equal(expandApprovedTicketRows([a]).rows[0].ticketNumber,row.ticket);
 await assert.rejects(save(admin,{...row,ticket:'1234567890123456789',reference:''}));
 await assert.rejects(save(admin,{...row,ticket:'79999991',reference:a.reference.toLowerCase()}));
 await assert.rejects(save(admin,{...row,ticket:'79999991',reference:''},row));
 assert.equal((await db.collection('dm4Tickets').doc(ID+'_79999991').get()).exists,false);
 assert.equal((await save(admin,{...row,ticket:'79999991',reference:''},{...row,ticket:'080000000',reference:''})).imported,2);
 const report=await dispatch(db,admin,{op:'history-report'});
 assert.ok(report.rows.some(x=>x.ticket===row.ticket&&x.eligible&&x.by===admin.uid));
 assert.equal((await l.get()).data().nextTicketNumber,start.nextTicketNumber+3);
 assert.equal((await db.collection('dm4Audit').where('action','==','previously_sold').get()).size,3);
 await l.update({status:'drawn'});
 await assert.rejects(save(admin,{...row,ticket:'79999992',reference:''}));
});

test('administrator-only reports and gated final draw, exactly once on isolated closed register',async()=>{
 for(const op of ['ledger','activity']){
  await assert.rejects(dispatch(db,employee,{op}));
  assert((await dispatch(db,admin,{op})).rows.length);
 }
 const p={op:'final-draw',confirm:ID};
 await assert.rejects(dispatch(db,admin,p,{env:{}}));
 const override={env:{DM4_DRAW_ENABLED:'true'}};
 await assert.rejects(dispatch(db,employee,p,override));
 await l.update({status:'closed'});
 await control(db).update({active:false});
 await assert.rejects(dispatch(db,admin,p,override),/reconcile/);
 for(const d of (await db.collection('dm4Gaps').get()).docs)await d.ref.update({state:'resolved'});
 for(const d of (await db.collection('dm4Orders').get()).docs)await d.ref.update({attention:false});
 const outcomes=await Promise.allSettled([dispatch(db,admin,p,override),dispatch(db,admin,p,override)]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await l.get()).data().status,'drawn');
 assert.equal((await db.collection('dm4Audit').where('action','==','draw_saved').get()).size,1);
});

test('permanent private register opens once without any PC or active purchase route',async()=>{
 const root=db.collection('commission').doc('private');
 const local={collection:k=>root.collection(k),runTransaction:db.runTransaction.bind(db),getAll:db.getAll.bind(db)};
 const {openRegister}=require('./dan-mart/open-register.cjs');
 const {template,validate}=require('./dan-mart/staff.cjs');
 const input=template();input.tenantId='private';
 input.users.forEach((v,i)=>{v.email='staff'+i+'@example.invalid';v.displayName=v.slot});
 const plan=validate(input);
 const people=new Map(plan.users.map(u=>[u.uid,{...u,tenantId:input.tenantId,disabled:u.slot==='imo',emailVerified:u.slot!=='imo'}]));
 const tenant={tenantId:input.tenantId,getUser:async uid=>people.get(uid),updateUser:async(uid,p)=>Object.assign(people.get(uid),p),revokeRefreshTokens:async()=>{}};
 await local.collection('securityConfiguration').doc('dm4Auth').create({tenantId:'private'});
 await local.collection('securityConfiguration').doc('adminAuth').create({tenantId:'general',publicAdminRecoveryBlocked:true});
 assert.equal((await openRegister(local,tenant,plan,'operator')).created,false);
 assert.equal((await openRegister(local,tenant,plan,'operator',true)).created,true);
 await assert.rejects(openRegister(local,tenant,plan,'operator',true));
 const [a]=plan.users,act=(user,p)=>dispatch(local,{uid:user.uid},p,{tenant});
 assert.equal((await act(a,{op:'list'})).enabled,false);
 assert.deepEqual((await act(a,{op:'staff'})).assignments,{});
 const created=[];tenant.createUser=async u=>{created.push(u);people.set(u.uid,{...u,tenantId:'private'});return u};
 const make=(channel,index)=>({op:'create-employee',name:'Person '+index,email:'work'+index+'@example.invalid',password:'Example-only-word-'+index,channel});
 for(const [idx,ch] of ['telegram','whatsapp','imo','telegram'].entries())await act(a,make(ch,idx));
 const [t,w,i,x]=created;
 await assert.rejects(act(a,make('administrator',5)));
 await assert.rejects(act(a,{...make('imo',6),password:'short'}));
 assert.equal((await act(t,{op:'list'})).scope,'telegram');
 for(const op of ['staff','create-employee','edit-employee','employee-login','employee-history','reset-password']){
    await assert.rejects(act(t,{...make('imo',7),op,uid:x.uid}));
 }
 await act(a,{...make('imo',8),op:'edit-employee',uid:x.uid});
 assert.equal((await act(x,{op:'list'})).scope,'imo');
 assert.equal(people.get(x.uid).email,'work8@example.invalid');
 await act(a,{op:'reset-password',uid:x.uid,password:'replacement-secret-123'});
 assert.equal(people.get(x.uid).password,'replacement-secret-123');
 const history=await act(a,{op:'employee-history',uid:x.uid});
 assert.ok(history.rows.length>=6);assert(!JSON.stringify(history).includes('secret'));
 await assert.rejects(act(a,{op:'employee-login',uid:'outsider',enable:true}));
 assert.equal((await act(w,{op:'list'})).scope,'whatsapp');
 assert.equal((await local.collection('lotteries').doc(ID).get()).exists,false);
 await assert.rejects(act(a,{op:'manual',text:'Demo Guest',bytes:'fake',message:'demo'}));
 await assert.rejects(act(t,{op:'employee-login',uid:i.uid,enable:true}));
 await assert.rejects(act(a,{op:'employee-login',uid:a.uid,enable:false}));
 await act(a,{op:'employee-login',uid:i.uid,enable:false});
 assert((await act(a,{op:'staff'})).people[i.uid].disabled);
 await act(a,{op:'employee-login',uid:i.uid,enable:true});assert.equal(people.get(i.uid).disabled,false);
 await act(a,{op:'employee-login',uid:i.uid,enable:false});assert.equal(people.get(i.uid).disabled,true);
 await act(a,{op:'history-import',rows:[{name:'Example Person',phone:'0700000002',ticket:'00000012',saleDate:'2025-02-02'}]});
 assert.equal((await act(a,{op:'history-report',search:'+251700000002'})).rows[0].ticket,'00000012');
 await assert.rejects(act(t,{op:'history-report'}));
});
