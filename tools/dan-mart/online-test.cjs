'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {test,after}=require('node:test');
if(process.env.FIREBASE_STORAGE_EMULATOR_HOST!=='127.0.0.1:9199'||process.env.GOOGLE_APPLICATION_CREDENTIALS||process.env.GCLOUD_PROJECT!=='demo-dan-mart'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080')throw Error('emulator only');
Object.assign(process.env,{METADATA_SERVER_DETECTION:'none',STORAGE_EMULATOR_HOST:'http://127.0.0.1:9199'});
const app=require('firebase-admin/app').initializeApp({projectId:'demo-dan-mart'});
const root=require('firebase-admin/firestore').getFirestore(app);
const {scoped,manage,run,collect}=require('../../lib/dan-mart/online.cjs');
const {control,ref,sha}=require('../../lib/dan-mart/policy.cjs');
const {authenticate}=require('../../lib/dan-mart/workstations.cjs');
after(()=>require('firebase-admin/app').deleteApp(app));
test('Private dual registers, GM, browser signatures, automatic and manual verification, global claims',async()=>{
 const base={tenantManager:()=>({authForTenant:tenantId=>({getUserByEmail:async email=>({uid:'staff',email,emailVerified:true,tenantId})})})};
 const caller={uid:'general',firebase:{tenant:'root',sign_in_second_factor:'totp'}},actor={uid:'staff'};
 await root.doc('securityConfiguration/adminAuth').set({tenantId:'root',publicAdminRecoveryBlocked:true});
 await root.doc('securityConfiguration/dm4Auth').set({tenantId:'staff'});
 await root.doc('users/general').set({role:'generalAdmin'});
 Object.assign(process.env,{VERCEL_ENV:'production',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',CHECK_ET_API_KEY:'mock',
   LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'g'.repeat(40),
   LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-3600000).toISOString(),DANMART_TEST_LIVE:'true',DANMART_FINAL_LIVE:'false'});
 const a=scoped(root,'danmart-test'),b=scoped(root,'danmart');
 assert.throws(()=>scoped(root,'../danmart'));
 const gm=(db,op,p={})=>manage(root,base,caller,db.online,{op,...p});
 const change={number:'1000000046732',holder:'SAMPLE STORE',price:10,revision:0,email:'staff@example.test'};
 await assert.rejects(manage(root,base,{...caller,firebase:{tenant:'root'}},a.online,{op:'save',...change}));
 assert.equal((await gm(b,'settings')).price,2500);
 await gm(a,'save',change);
 await assert.rejects(gm(b,'save',change));
 await gm(b,'save',{...change,number:'1000000046733',price:2500});
 const release={number:change.number,verified:true,revision:1,confirm:a.online};
 await assert.rejects(gm(b,'start',{...release,number:'1000000046733',confirm:b.online}));
 await assert.rejects(gm(a,'start',{...release,verified:false}));
 await gm(a,'start',release);
 await assert.rejects(gm(a,'save',{...change,revision:1}));
 const {code}=await run(a,actor,{op:'issue-code',slot:'pc2',name:'Demo Operator'});
 const keys=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 function signed(payload){
  const publicKey=keys.publicKey.export({format:'der',type:'spki'}).toString('base64'),at=Date.now(),nonce=crypto.randomUUID();
  const signature=crypto.sign('sha256',Buffer.from(JSON.stringify([a.online,'operator-v1',publicKey,nonce,at,payload])),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  return {publicKey,at,nonce,signature,payload};
 }
 const pair=signed({op:'pair',code});
 await assert.rejects(authenticate(b,pair));
 await authenticate(a,pair);
 await assert.rejects(authenticate(a,pair));
 const check=signed({op:'status'}),operator=await authenticate(a,check);
 await assert.rejects(authenticate(a,check));
 await assert.rejects(authenticate(a,signed({op:'ledger'})));
 const reg={accountHash:sha('dm4-cbe|'+change.number),tail:'6732'};
 const bind={...reg,op:'bind',code:(await run(a,actor,{op:'collector-code'})).code.slice(1)};
 await assert.rejects(collect(a,{...bind,tail:'0000'}));
 const bank={...reg,...await collect(a,bind)};
 await assert.rejects(collect(a,bind));
 const docs=new Map(),fixtures=new Map(),calls=[];
 const input={store:async(bytes,info)=>{assert.match(info.proofPath,/^payment-proofs\/danmart-test\//);docs.set(info.digest,bytes)},read:async row=>({buffer:docs.get(row.digest)}),
   verify:async args=>{
    calls.push(args);
    const ref=fixtures.get(sha(args.receiptFile.buffer)).split(/\s+/)[1];
    return {verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',currency:'ETB',status:'completed',
     amount:10,receiverName:'SAMPLE STORE',reportedTransactionNumber:ref,transactionDate:new Date().toISOString(),
     providerDuplicate:false,providerCbeAccountCheck:true,strictReceiverMatchRequested:true,providerReceiverCheck:'match',
     providerCheckStatus:'pass',providerAmountCheck:'match',receiverAccountStatus:'exact_match'};
   }};
 const tick=Date.now();
 const payment=i=>({...reg,op:'credit',internalReference:'YOAS-'+crypto.randomUUID().toUpperCase(),reference:'FT999999999'+i,event:sha('event'+i),cents:1000,receiver:change.number,
  currency:'ETB',holder:'SAMPLE STORE',paidMs:tick,observedMs:tick,bankReceipt:true,state:'completed'});
 const credit=event=>collect(a,{...bank,op:'credit',event});
 const submit=(i,price='10.00',suffix='paid',platform='telegram',who=operator)=>{
  const bytes=Buffer.alloc(512,i);Buffer.from('89504e470d0a1a0a','hex').copy(bytes);
  const text='Reference '+payment(i).reference+'\n'+(suffix==='paid'?'Amount: ETB '+price:'ETB '+price+' '+suffix);
  fixtures.set(sha(bytes),text);
  return run(a,who,{op:'manual',message:'test'+i,platform,text:'Name: Demo Guest, 0700000000',bytes:bytes.toString('base64')},{...input,recognizeImage:async()=>text});
 };
 await assert.rejects(submit(1,'10.00','paid','imo'));
 const first=payment(1);await credit(first);await credit(first);
 const one=await submit(1);
 assert.equal(one.state,'approved');assert.equal(calls.length,0);
 assert.equal((await submit(1)).id,one.id);
 const draft=await run(a,operator,{op:'draft',id:one.id});
 assert.match(draft.draft,/Demo Guest/);
 const two=await submit(2);assert.equal(two.state,'approved');
 const late={...payment(2),paidMs:null,bankReceipt:false,state:'pending'};
 await credit(late);
 assert.equal((await ref(a,'Orders',two.id).get()).data().internalReference,late.internalReference);
 assert.equal(calls[0].accountNumber,change.number);assert.equal(calls[0].expectedAmount,10);
 assert.equal((await submit(3,'2500.00')).state,'review');
 const four=payment(4);await credit(four);
 const review=await submit(5,'10.00','debited');
 const row=(await ref(a,'Orders',review.id).get()).data();
 const refs={id:row.id,at:row.updatedAt.toMillis(),senderReference:payment(5).reference,receiverReference:four.reference};
 const match=await run(a,actor,{op:'match-bank',...refs},input);
 const approval={op:'approve-bank',...refs,amount:10,currency:'ETB',account:change.number,holder:'SAMPLE STORE',
   paidMs:tick,version:match.version,confirmed:true,note:'Test unique bank evidence'};
 await assert.rejects(run(a,actor,{...approval,amount:2500},input));
 assert.equal((await run(a,actor,approval,input)).state,'approved');
 await assert.rejects(run(a,actor,approval,input));
 const noFt={...payment(6),reference:'',bankReceipt:false,state:'pending',pendingReason:'v2_pending'};
 await credit(noFt);
 await credit({...noFt,reference:payment(6).reference});
 assert.equal((await a.collection('dm4Credits').get()).size,4);
 const row0={name:'Example',phone:'0700000000',ticket:'000000000000000123456789',saleDate:'2024-02-01'};
 const historical=(db,reference,ticket=row0.ticket)=>run(db,actor,{op:'history-import',rows:[{...row0,reference,ticket}]});
 await assert.rejects(historical(b,first.reference));
 await assert.rejects(historical(b,payment(5).reference));
 await historical(b,'REFTEST');
 await historical(a,'REFLIVE');
 await assert.rejects(historical(b,'REFTEST2','123456789'));
 assert.equal((await run(b,actor,{op:'history-report'})).total,1);
 assert.equal((await run(a,actor,{op:'daily',date:row0.saleDate})).rows[0].cents,1000);
 await run(a,actor,{op:'template',text:'ዕጫ {ticket}'});
 assert.equal((await run(a,actor,{op:'draft',ticket:row0.ticket})).draft,'ዕጫ '+row0.ticket);
 await assert.rejects(run(a,operator,{op:'draft',ticket:row0.ticket}));
 await assert.rejects(run(b,actor,{op:'draft',id:one.id}));
 assert.equal((await run(a,operator,{op:'list'})).enabled,true);
 // Real image OCR + private storage emulator. Never allow an external fallback in this test.
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="500"><rect width="100%" height="100%" fill="white"/><g font-size="48" font-family="Arial"><text x="80" y="90">CBE TEST ONLY</text><text x="80" y="210">Reference FT9999999998</text><text x="80" y="335">Amount: ETB 10.00</text></g></svg>';
 const bytes=await require('sharp')(Buffer.from(svg)).png().toBuffer();
 await credit(payment(8));
 const ocr=await run(a,actor,{op:'manual',platform:'imo',message:'png',text:'Name: Test Hana, Phone: 0700000000',bytes:bytes.toString('base64')},{verify:async()=>null});
 assert.equal(ocr.reference,payment(8).reference);assert.equal(ocr.state,'approved');
 const proof=await run(a,actor,{op:'proof',id:ocr.id});
 assert.equal(proof.bytes,bytes.toString('base64'));
 await assert.rejects(run(a,operator,{op:'draft',id:ocr.id}));
 const concurrent=await Promise.allSettled([historical(a,'CONCURRENT','00040004'),historical(b,'CONCURRENT','00040004')]);
 assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
 await run(a,actor,{op:'deactivate',slot:'pc2'});
 await assert.rejects(authenticate(a,signed({op:'status'})));
 await gm(a,'pause',{revision:1});await assert.rejects(submit(8,'10','paid','imo',actor));
 await credit(payment(9));
 assert.equal((await a.collection('dm4Credits').get()).size,6);
 assert.equal((await control(root).get()).exists,false);
 const gmCaller={...caller,email:'general@example.test',email_verified:true};
 await manage(root,base,gmCaller,a.online,{op:'save',...change,self:true,revision:1});
 assert.equal((await gm(a,'settings')).self,true);
 await assert.rejects(run(a,actor,{op:'history-report'}));
 await assert.rejects(credit(payment(10)));
 await assert.rejects(manage(root,base,gmCaller,b.online,{op:'save',...change,self:true,revision:1}));
});
