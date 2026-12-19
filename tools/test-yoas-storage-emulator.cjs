'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const projectId='demo-yoas-storage';
const storageOrigin='http://127.0.0.1:9199';
if(process.env.GCLOUD_PROJECT!==projectId||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||
   process.env.FIREBASE_STORAGE_EMULATOR_HOST!=='127.0.0.1:9199'||
   (process.env.STORAGE_EMULATOR_HOST&&process.env.STORAGE_EMULATOR_HOST!==storageOrigin)||
   process.env.FIREBASE_SERVICE_ACCOUNT_JSON||process.env.GOOGLE_APPLICATION_CREDENTIALS)
  throw Error('Only the isolated Firestore and Storage emulators are permitted');
const {env,token}=require('../tests/yoas/fixtures.cjs');
const {target,pilot,grantRef,action}=require('../lib/yoas/pilot.cjs');
const {queue}=require('../lib/yoas/queue.cjs');
const {seconds}=require('../lib/yoas/settings.cjs');
const {prepare,sweep}=require('../lib/yoas/proof-store.cjs');
const {BUCKET}=require('../api/customer/_receipt-upload');
const {pdf}=require('../tests/yoas/bridge-cases.cjs');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {getStorage}=require('firebase-admin/storage');
const secret=()=>randomBytes(32).toString('hex');
Object.assign(process.env,env,{METADATA_SERVER_DETECTION:'none',STORAGE_EMULATOR_HOST:storageOrigin,
  YOAS_TEST_CHAT_IDS:'202',YOAS_PURCHASE_CHAT_ID:'202',YOAS_PURCHASE_TARGET:target,
  YOAS_PURCHASE_ENABLED:'true',YOAS_PURCHASE_RUN:secret().slice(0,32),PAYMENT_PROOF_TOKEN_SECRET:secret(),
  LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',
  LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-600000).toISOString(),
  LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:secret(),LOTTERY_PUBLIC_RATE_LIMIT_MODE:'enforce',
  LOTTERY_PUBLIC_RATE_LIMIT_PEPPER:secret(),CHECK_ET_API_KEY:'local-only'});
test('Firebase Admin SDK writes, finalizes and verifies private originals on loopback only',async t=>{
  const app=initializeApp({projectId});
  t.after(()=>deleteApp(app));
  const db=getFirestore(),bucket=getStorage().bucket(BUCKET);
  assert.equal(bucket.storage.apiEndpoint,storageOrigin);
  const p=pilot(),q=queue(db,p.cfg);
  const account='1000000000123',holder='FICTIONAL TRAINING CENTER';
  await db.collection('lotteries').doc(target).set({name:'test 222',price:10,status:'active',
    approvalMode:'automatic',paymentEvidenceMode:'standard',paymentAccounts:[{bank:'CBE',number:account,holderName:holder}]});
  await db.collection('autoApprovalActivations').doc(target).set({account,holderKey:holder,enabled:true,version:1,activatedAt:new Date()});
  await grantRef(db).set({price:10,lotteryId:target,device:p.device,run:p.run,mailbox:p.box,
    enabled:true,opensAt:new Date(Date.now()-15000),closesAt:new Date(Date.now()+600000)});
  const bytes=pdf('FT8889991234','40.00');
  const scope=p.cfg.label('conversation','test',202);
  const id=p.cfg.label('message',scope,1);
  await q.put(p.box,id,{mid:1,date:seconds(),scope,kind:'message',batch:p.batch,
    fields:{names:['Fiction Sample'],phones:['0900000001'],flags:[]}},bytes);
  const {item}=await q.handle({op:'next'});
  await q.handle({op:'ack',id,box:p.box,version:item.version});
  const req={method:'POST',body:{action,ids:[id]},headers:{'content-type':'application/json',
    authorization:'Bearer '+token,'x-forwarded-for':'192.0.2.3'}};
  const res={setHeader(){},status(n){this.code=n;return this;},json(body){this.body=body;}};
  const endpoint=require('../api/customer/create-request');
  await endpoint(req,res);
  assert.equal(res.code,200);
  assert.deepEqual(res.body,{status:'submitted',quantity:4,amountMinor:4000});
  const orders=await db.collection('ticketRequests').get();
  assert.equal(orders.size,1);
  const data=orders.docs[0].data();
  assert.equal(data.status,'pending');assert.deepEqual(data.ticketNumbers,[]);
  assert.equal(data.proofOriginalBytes,bytes.length);
  assert.deepEqual((await bucket.file(data.proofPath).download())[0],bytes);
  assert.equal((await bucket.getFiles({prefix:'payment-proof-incoming/'}))[0].length,0);
  const read=await fetch(storageOrigin+'/v0/b/'+BUCKET+'/o/'+encodeURIComponent(data.proofPath)+'?alt=media',{redirect:'error'});
  assert.ok([401,403].includes(read.status),'anonymous receipt reads must be denied');
  const abandoned=prepare(db,pdf('FT8889994444','20.00'),'application/pdf');
  await abandoned.ref.create({...abandoned.record,deadline:new Date(Date.now()-5000)});
  await abandoned.write();
  await sweep(db);
  assert.equal((await abandoned.ref.get()).exists,false);
  assert.equal((await bucket.getFiles({prefix:'payment-proof-incoming/'}))[0].length,0);
  assert.deepEqual((await bucket.file(data.proofPath).download())[0],bytes);
});
