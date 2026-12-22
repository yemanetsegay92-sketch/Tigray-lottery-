'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {test,after}=require('node:test');
if(process.env.GCLOUD_PROJECT!=='demo-dan-mart'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080')throw Error('emulator only');
process.env.DM4_CBE_ACCOUNT='1000000018013';
process.env.DM4_MANAGED_ROUTING='true';
delete process.env.DAN_MART_ROUND_4_LIVE;
const app=require('firebase-admin/app').initializeApp({projectId:'demo-dan-mart'});
const db=require('firebase-admin/firestore').getFirestore(app);
const {manager,enroll}=require('../../lib/dan-mart/commission.cjs');
const {ID,control}=require('../../lib/dan-mart/policy.cjs');
const {authenticate}=require('../../lib/dan-mart/workstations.cjs');
const {sign}=require('./relay.cjs');
after(()=>require('firebase-admin/app').deleteApp(app));
test('isolated GM onboarding, revocation, signed sources, admin rotation and sales lock',async()=>{
 const users={},auth={tenantId:'staff',createUser:async u=>users[u.uid]={...u,tenantId:'staff',disabled:false},
 getUser:async id=>users[id],updateUser:async(id,p)=>Object.assign(users[id],p),revokeRefreshTokens:async()=>{}};
 const base={tenantManager:()=>({authForTenant:()=>auth})};
 const caller={uid:'general',firebase:{tenant:'root',sign_in_second_factor:'totp'}};
 const call=(op,p={})=>manager(db,base,caller,{op,...p});
 await db.doc('securityConfiguration/adminAuth').set({tenantId:'root',publicAdminRecoveryBlocked:true});
 await db.doc('securityConfiguration/dm4Auth').set({tenantId:'staff'});
 await db.doc('users/general').set({role:'lotteryAdmin'});
 const change={confirm:ID,number:'1000000046732',holder:'Sample Store',price:1375.25,revision:0};
 await assert.rejects(call('save-payment',change));
 await assert.rejects(call('report'));
 await db.doc('users/general').set({role:'generalAdmin'});
 await assert.rejects(manager(db,base,{uid:'general',firebase:{tenant:'root'}},{op:'report'}));
 assert.equal((await call('report')).payment.price,2500);
 for(const edit of [{number:'123'},{holder:' '},{price:-1},{price:0.001},{price:'2500'}])await assert.rejects(call('save-payment',{...change,...edit}));
 await call('save-payment',change);
 await assert.rejects(call('save-payment',change));
 await call('invite',{current:'',name:'First',email:'first@example.test'});
 const uid=(await call('report')).invite.uid;
 await assert.rejects(call('confirm',{uid}));
 users[uid].emailVerified=true;
 await call('confirm',{uid});
 await call('disable',{uid});assert(users[uid].disabled);
 await call('reactivate',{uid});assert(!users[uid].disabled);
 await assert.rejects(call('issue-code',{slot:'pc1',name:'Staff'}));
 for(const slot of ['pc1','pc2','pc3','pc4']){
  if(slot!=='pc1'){
   const operator=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
   const pub=operator.publicKey.export({type:'spki',format:'der'}).toString('base64');
   const pair=code=>{
    const payload={op:'pair',code},nonce=crypto.randomUUID(),at=Date.now();
    const signature=crypto.sign('sha256',Buffer.from(JSON.stringify([ID,'operator-v1',pub,nonce,at,payload])),{key:operator.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
    return authenticate(db,{payload,at,nonce,publicKey:pub,signature});
   };
   const opt={slot,name:'Staff'};
   const first=await call('issue-code',opt);
   await call('revoke-code',{slot});await assert.rejects(pair(first.code));
   const next=await call('issue-code',opt);await pair(next.code);await assert.rejects(pair(next.code));
  }
  const k=crypto.generateKeyPairSync('ed25519'),publicKey=k.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const pkt=code=>sign(k,slot,{op:'source-pair',publicKey,code,extension:slot==='pc2'?'':'a'.repeat(32),digest:'b'.repeat(64)});
  const old=await call('source-code',{slot}),fresh=await call('source-code',{slot});
  await assert.rejects(enroll(db,pkt(old.code)));
  const packet=pkt(fresh.code);
  await assert.rejects(enroll(db,{...packet,signature:'x'.repeat(88)}));
  await enroll(db,packet);await assert.rejects(enroll(db,packet));
 }
 const rows=(await call('report')).rows;
 await call('register',{fingerprints:Object.fromEntries(rows.map(x=>[x.id,x.fingerprint]))});
 assert.equal((await control(db).get()).data().devices.length,4);
 await call('telegram');
 await assert.rejects(call('release',{confirmed:true,confirm:ID}));
 await assert.rejects(call('pause',{confirm:ID}));
 await call('invite',{name:'New',email:'second@example.test',current:uid,replace:true});
 const second=(await call('report')).invite.uid;
 users[second].emailVerified=true;
 await call('confirm',{uid:second,replace:true});
 assert(users[uid].disabled);assert.equal((await call('report')).admin.uid,second);
 assert.equal((await control(db).get()).data().active,false);
 assert(!(await db.doc('lotteries/'+ID).get()).exists);
 assert(!(await db.doc('autoApprovalActivations/'+ID).get()).exists);
 const {sha,ref}=require('../../lib/dan-mart/policy.cjs');
 const {launch}=require('../../lib/dan-mart/launch.cjs');
 const lot=ref(db,'Lotteries',ID);
 assert.equal((await lot.get()).data().price,1375.25);
 assert.equal((await lot.get()).data().paymentAccounts[0].number,change.number);
 const c=(await control(db).get()).data(),actor={uid:second};
 const seed='8'.repeat(64),now=Date.now(),at=new Date(now);
 Object.assign(process.env,{VERCEL_ENV:'production',DM4_TELEGRAM_ENABLED:'true',DAN_MART_ROUND_4_LIVE:'true',
   DM4_RELEASE_SHA256:sha(seed),DM4_RELEASE_UNTIL_MS:String(now+1200000),DM4_TELEGRAM_QUEUE_KEY_HEX:'e'.repeat(64),
   TELEGRAM_ADMIN_WEBHOOK_SECRET:'fixture',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',CHECK_ET_API_KEY:'mock',
   LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'g'.repeat(40),
   LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(now-3600000).toISOString()});
 await ref(db,'Commission',ID).update({confirmed:true,owner:'123',pin:'c'.repeat(64)});
 await ref(db,'Presence','pc1').set({seen:now,uid:second});
 for(const {id,ch} of rows){
  if(id!=='pc1')await ref(db,'StationRequests',id).set({seen:now,uid:c.workstations[id].uid});
  await ref(db,'Sources',ch).set({online:true,at});
 }
 const release={confirmed:true,confirm:ID,revision:1},bank=ref(db,'Sources','collector');
 await bank.update({tail:'6732',accountHash:sha('dm4-cbe|1000000006732')});
 await assert.rejects(call('release',release),/verify_receiver/);
 await bank.update({accountHash:sha('dm4-cbe|'+change.number)});
 await call('release',release);
 const start={...release,op:'accept-installation',account:change.number,holder:'SAMPLE STORE',release:seed};
 await assert.rejects(launch(db,actor,{...start,holder:'WRONG'}));
 await launch(db,actor,start);
 const {service,order}=require('../../lib/dan-mart/service.cjs');
 const {dispatch}=require('../../lib/dan-mart/api.cjs');
 const docs=new Map(),fixtures=new Map(),calls=[];
 const input={store:async(bytes,info)=>docs.set(info.digest,bytes),read:async row=>({buffer:docs.get(row.digest)}),

   verify:async args=>{
    calls.push(args);
    const ref=fixtures.get(sha(args.receiptFile.buffer)).split(/\s+/)[1];
    return {verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',currency:'ETB',status:'completed',
     amount:1375.25,receiverName:'SAMPLE STORE',reportedTransactionNumber:ref,transactionDate:new Date().toISOString(),
     providerDuplicate:false,providerCbeAccountCheck:true,strictReceiverMatchRequested:true,providerReceiverCheck:'match',
     providerCheckStatus:'pass',providerAmountCheck:'match',receiverAccountStatus:'exact_match'};
   }};
 const svc=service(db,input),collector={channel:'collector',device:'pc1',account:c.devices[0].routes.collector,publicKey:c.devices[0].publicKey};
 const tick=Date.now();
 const payment=i=>({reference:'FT999999999'+i,event:sha('event'+i),tail:'6732',cents:137525,receiver:change.number,
  currency:'ETB',holder:'SAMPLE STORE',accountHash:sha('dm4-cbe|'+change.number),paidMs:tick,observedMs:tick,bankReceipt:true,state:'completed'});
 const submit=(i,price='1375.25',suffix='paid')=>{
  const b=Buffer.alloc(512,i);Buffer.from('89504e470d0a1a0a','hex').copy(b);
  fixtures.set(sha(b),'Reference '+payment(i).reference+'\n'+(suffix==='paid'?'Amount: ETB '+price:'ETB '+price+' '+suffix));
  input.recognizeImage=async()=>fixtures.get(sha(b));
  return service(db,input).receive(actor,{message:'test'+i,text:'Name: Demo Guest, 0700000000',bytes:b.toString('base64')});
 };
 await svc.credit(collector,payment(1));
 const one=await submit(1);
 assert.equal(one.state,'approved',JSON.stringify((await order(db,one.id).get()).data()));assert.equal(calls.length,0);
 assert.equal((await submit(2)).state,'approved');
 assert.equal(calls[0].accountNumber,change.number);assert.equal(calls[0].expectedAmount,1375.25);
 assert.equal((await submit(3,'2500.00')).state,'review');
 await svc.credit(collector,payment(4));
 const review=await submit(5,'1375.25','debited');
 const row=(await order(db,review.id).get()).data();
 const refs={id:row.id,at:row.updatedAt.toMillis(),senderReference:payment(5).reference,receiverReference:payment(4).reference};
 const match=await dispatch(db,actor,{op:'match-bank',...refs},input);
 const approval={op:'approve-bank',...refs,amount:1375.25,currency:'ETB',account:change.number,holder:'SAMPLE STORE',
   paidMs:tick,version:match.version,confirmed:true,note:'Test unique bank evidence'};
 await assert.rejects(dispatch(db,actor,{...approval,amount:2500},input));
 await dispatch(db,actor,approval,input);
 await assert.rejects(dispatch(db,actor,approval,input));
 const sale=(await ref(db,'Sales',one.id).get()).data();assert.equal(sale.total,1375.25);
 assert.equal(new Set((await db.collection('dm4Sales').get()).docs.map(d=>d.data().ticketLabels[0])).size,3);
 const updated={...change,price:1450,revision:1};
 await assert.rejects(call('save-payment',updated),/pause_sales_first/);
 await call('pause',{confirm:ID});
 await call('save-payment',updated);
 assert.equal((await lot.get()).data().price,1450);
 assert.deepEqual((await ref(db,'Sales',one.id).get()).data(),sale);
 assert.equal((await control(db).get()).data().verifiedBinding,null);
 await assert.rejects(call('release',{...release,revision:2}));
 process.env.DM4_RELEASE_SHA256=sha('9'.repeat(64));
 await assert.rejects(call('release',{...release,revision:2}));
 await bank.set({online:true,at,accountHash:sha('dm4-cbe|'+change.number),tail:'6732'});
 await call('release',{...release,revision:2});
 await launch(db,actor,{...start,revision:2,release:'9'.repeat(64)});
 assert.equal((await svc.credit(collector,payment(1))).state,'review');
 assert.deepEqual((await ref(db,'Sales',one.id).get()).data(),sale);
 await call('pause',{confirm:ID});
 assert.equal((await ref(db,'PaymentVersions','2').get()).data().previous.price,1375.25);
});
