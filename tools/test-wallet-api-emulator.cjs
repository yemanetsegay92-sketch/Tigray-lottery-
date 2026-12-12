'use strict';
// Isolated API integration: real Firestore emulator, synthetic Firebase tokens and
// synthetic provider responses; no production credentials, SMS or Check.et calls.
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {createRequire}=require('node:module');
if(!process.env.FIRESTORE_EMULATOR_HOST||!/^demo-[a-z0-9-]+$/i.test(process.env.GCLOUD_PROJECT||''))
 throw Error('Requires an isolated demo-* Firestore emulator');
if(process.env.VERCEL_ENV==='production')throw Error('Production tests are prohibited');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {paymentClaimRef}=require('../lib/payment-claims');
const app=initializeApp({projectId:process.env.GCLOUD_PROJECT},'wallet-api-synthetic-test');
const db=getFirestore(app);
after(()=>deleteApp(app));
process.env.WALLET_AUTO_DEPOSITS_ENABLED='false';
delete process.env.WALLET_CBE_AUTO_DEPOSIT_START_AT;
const walletAccount='1000123456789';
const receiptHash='a'.repeat(64);
function enableSyntheticAuto(){
 process.env.WALLET_AUTO_DEPOSITS_ENABLED='true';
 process.env.WALLET_CBE_AUTO_DEPOSIT_START_AT=new Date(Date.now()-30*86400000).toISOString();
}
function disableSyntheticAuto(){
 process.env.WALLET_AUTO_DEPOSITS_ENABLED='false';
 delete process.env.WALLET_CBE_AUTO_DEPOSIT_START_AT;
}
process.env.PAYMENT_PROOF_TOKEN_SECRET='synthetic-wallet-receipt-token-secret-2026';
process.env.CBE_WALLET_RECEIVING_ACCOUNT='1000000000000';
process.env.CBE_WALLET_RECEIVER_NAME='Synthetic Company';
const profiles={
 buyer:{uid:'api-test-buyer',phone_number:'+251911111115'},
 other:{uid:'api-test-other',phone_number:'+251911111116'},
 noPhone:{uid:'api-test-no-phone'},
 emailBuyer:{uid:'api-test-email',email:'email.buyer@example.test',email_verified:true},
 emailClone:{uid:'api-test-email-clone',email:'email.buyer@example.test',email_verified:true},
 emailUnverified:{uid:'api-test-email-unverified',email:'waiting@example.test',email_verified:false},
 general:{uid:'api-test-gm'},
 assigned:{uid:'api-test-assigned'},
 unrelated:{uid:'api-test-unrelated'}
};
const syntheticAuthTime=Math.floor(Date.now()/1000);
const authApi={verifyIdToken:async token=>{
 if(!profiles[token])throw Object.assign(new Error('Invalid test token'),{statusCode:401});
 return {...profiles[token],auth_time:syntheticAuthTime};
}};
let providerCalls=0;
const receiptFiles=new Map();
function storageFile(path){
 return {
  path,
  async getMetadata(){const entry=receiptFiles.get(path);if(!entry)throw Object.assign(new Error('missing'),{code:404});return [{
   size:String(entry.buffer.length),contentType:entry.mime,metadata:{proofsession:entry.session},md5Hash:'synthetic-md5',generation:'1'
  }]},
  async download(options={}){const entry=receiptFiles.get(path);if(!entry)throw Object.assign(new Error('missing'),{code:404});
   const start=Number(options.start||0),end=options.end==null?entry.buffer.length-1:Number(options.end);
   return [entry.buffer.subarray(start,end+1)];},
  async copy(target){const entry=receiptFiles.get(path);if(!entry)throw Object.assign(new Error('missing'),{code:404});
   receiptFiles.set(target.path,{...entry,buffer:Buffer.from(entry.buffer)});return [target];},
  async delete(){receiptFiles.delete(path)}
 };
}
const storageApi={bucket:()=>({file:storageFile})};
// Reproduce a cold production function where no default Firebase Admin app exists.
let defaultAdminAppInitialized=false;
function loadRoute(relative){
 const filename=require.resolve('../'+relative);
 const realRequire=createRequire(filename),module={exports:{}};
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{
  module,exports:module.exports,Buffer,console,process,setTimeout,clearTimeout,
  require:spec=>{
   if(spec==='firebase-admin/auth')return {getAuth:()=>{
     if(!defaultAdminAppInitialized)throw Error('Firebase Admin app not initialized before getAuth');
     return authApi;
   }};
   if(spec==='firebase-admin/storage')return {getStorage:()=>storageApi};
   if(spec==='../telegram/_lib')return {...realRequire(spec),adminDb:()=>{
     defaultAdminAppInitialized=true;
     return db;
   }};
   if(spec==='../../lib/checket-private-receipt')return {readFinalReceipt:async ({proofPath,proofMime})=>{
    const entry=receiptFiles.get(proofPath);if(!entry)throw Object.assign(new Error('Private receipt is unavailable.'),{statusCode:404});
    return {buffer:Buffer.from(entry.buffer),mime:proofMime};
   }};
   if(spec==='../../lib/cbe-receipt-reference')return {extractReferenceFromReceipt:async ({buffer})=>{
    const reference=buffer.toString().match(/FT[A-Z0-9]{8,30}/)?.[0];
    return reference?{ok:true,reference,originalReference:reference,candidates:[{original:reference,reference}]}:{ok:false,reason:'reference_not_found'};
   }};
   if(spec==='../../lib/checket-verify')return {verifyCheckEtPayment:async ({transactionNumber,receiptFile})=>{
    providerCalls++;
    const reference=String(transactionNumber||receiptFile?.buffer?.toString().match(/FT[A-Z0-9]{8,30}/)?.[0]||'');
    const common={verified:true,exists:true,providerSuccess:true,inputMethod:receiptFile?'pdf':'reference',
      providerDuplicate:false,providerHttpStatus:200,providerCode:'verified',
      bank:'cbe',reportedBank:'cbe',status:'completed',verificationMethod:'official',reportedTransactionNumber:reference,
      amount:100,currency:'ETB',providerCbeAccountCheck:true,providerReceiverCheck:'match',receiverAccountStatus:'exact_match',
      strictReceiverMatchRequested:true,providerCheckStatus:'pass',providerAmountCheck:'match',
      receiverName:'Synthetic Company',transactionDate:new Date().toISOString()};
    if(reference==='FTAPIEMUAUTOAPPROVE01')return {...common,payerName:'An unrelated legitimate payer',
      receiverAccountStatus:'masked_unverifiable',maskedReceiverSuffix:'6789',
      receiverName:'Mrs. Synthetic Company',transactionDate:new Date(Date.now()-10*86400000).toISOString()};
    if(reference==='FTAPIEMUAUTOREJECT01')return {...common,verified:false,providerHttpStatus:422,providerCode:'amount_mismatch',
      providerAmountCheck:'lower',amount:50};
    if(['FTAPIEMUAUTOWRONG01','FTAPIEMUAUTOWRONG02','FTAPIEMUCHANGEFILE01'].includes(reference)){
     if(reference==='FTAPIEMUCHANGEFILE01'){
      const pending=(await db.collection('depositRequests').where('reference','==',reference).get()).docs[0];
      await pending.ref.update({proofSha256:receiptHash});
     }
     return {...common,verified:false,providerSuccess:false,exists:false,providerHttpStatus:422,providerCode:'account_mismatch',
      reportedTransactionNumber:reference==='FTAPIEMUAUTOWRONG01'?'V2 Alternate receipt ID':'',transactionDate:null,
      providerReceiverCheck:'unknown',receiverAccountStatus:'not_returned',providerCbeAccountCheck:false};
    }
    if(reference==='FTAPIEMUPRECUTOVER01')return {...common,transactionDate:new Date(Date.now()-31*86400000).toISOString()};
    if(reference==='FTAPIEMUAUTODUPLICATE01')return {...common,verified:false,providerHttpStatus:409,providerCode:'duplicate',providerDuplicate:true};
    if(reference==='FTAPIEMUAUTORACE01'){
     await paymentClaimRef(db,reference).create({requestId:'direct-ticket-won-race',lotteryId:'api-test-lottery',status:'consumed'});
    }
    if(reference==='FTAPIEMUUNCERTAIN01')return {...common,receiverAccountStatus:'not_returned',providerCbeAccountCheck:false};
    return common;
   }};
   return realRequire(spec);
  }
 },{filename});
 return module.exports;
}
const customer=loadRoute('api/customer/create-request.js');
const admin=loadRoute('api/admin/approvals.js');
async function send(handler,token,body){
 let status=0,result;
 const res={setHeader(){},status(n){status=n;return this},json(x){result=x;return this}};
 await handler({method:'POST',headers:token?{authorization:'Bearer '+token}:{},body},res);
 return {status,result};
}
const customerAction=(token,action,body={})=>send(customer,token,{action,...body});
const adminAction=(token,action,body={})=>send(admin,token,{action,...body});
function syntheticReceipt(uid,reference){
 const {signToken,receiptPath}=require('../api/customer/_receipt-upload');
 const session=require('node:crypto').randomBytes(16).toString('hex'),mime='application/pdf',scope='wallet_'+profiles[uid].uid;
 const path=receiptPath(scope,session,'pdf');
 const buffer=Buffer.from(`%PDF-1.4\nSynthetic original CBE receipt ${reference}\n%%EOF`);
 receiptFiles.set(path,{buffer,mime,session});
 return signToken({v:1,lotteryId:scope,mime,session,path,exp:Date.now()+10*60*1000});
}
function depositBody(uid,reference,amountEtb='100',legalName){return {
 amountEtb,legalName:legalName||profiles[uid].uid,proofUploadToken:syntheticReceipt(uid,reference)
};}
let depositId,firstPurchase,secondPurchase;
test('synthetic token verification preserves its original authentication time across a clock tick',async context=>{
 const issued=await authApi.verifyIdToken('assigned');
 context.mock.method(Date,'now',()=>(issued.auth_time+1)*1000);
 assert.equal((await authApi.verifyIdToken('assigned')).auth_time,issued.auth_time);
});
test('wallet status is public but contains only server-authorized capability booleans',async()=>{
 await db.collection('companyWalletConfig').doc('tigray-lottery').set({companyId:'tigray-lottery',bank:'CBE',
  receivingAccount:walletAccount,receivingHolderName:'Synthetic Company'});
 const status=await customerAction('','wallet-status');
 assert.equal(status.status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(status.result)),{ok:true,capabilities:{registration:true,deposits:true,purchases:true},
  receivingAccount:{configured:true,bank:'CBE',account:walletAccount,holderName:'Synthetic Company'}});
});
test('synthetic wallet API setup',async()=>{
 await Promise.all([
  db.collection('users').doc(profiles.general.uid).set({role:'generalAdmin',lotteryIds:[]}),
  db.collection('users').doc(profiles.assigned.uid).set({role:'lotteryAdmin',lotteryIds:['api-test-lottery']}),
  db.collection('users').doc(profiles.unrelated.uid).set({role:'lotteryAdmin',lotteryIds:['other-lottery']}),
  db.collection('lotteries').doc('api-test-lottery').set({
   status:'active',price:25,min:1,max:50,nextTicketNumber:1
  })
 ]);
});
test('registration requires a verified phone or email token and initializes exactly one zero-balance wallet',async()=>{
 const anonymous=await customerAction('', 'wallet-register',{name:'Synthetic One'});
 assert.equal(anonymous.status,401);
 const noPhone=await customerAction('noPhone','wallet-register',{name:'Synthetic One'});
 assert.equal(noPhone.status,403);
 const unverified=await customerAction('emailUnverified','wallet-register',{name:'Waiting Customer',contactPhone:'0911222333'});
 assert.equal(unverified.status,403);
 const a=await customerAction('buyer','wallet-register',{name:'Synthetic One'});
 assert.equal(a.status,200,JSON.stringify(a.result));assert.equal(a.result.customer.balanceSantim,0);
 const again=await customerAction('buyer','wallet-register',{name:'Synthetic One'});
 assert.equal(again.status,200);assert.equal(again.result.customer.balanceSantim,0);
 const other=await customerAction('other','wallet-register',{name:'Synthetic Other'});
 assert.equal(other.status,200);
 assert.equal((await db.collection('walletAccounts').where('uid','==',profiles.buyer.uid).get()).size,1);
 const email=await customerAction('emailBuyer','wallet-register',{name:'Verified Email Customer',contactPhone:'0711222333'});
 assert.equal(email.status,200,JSON.stringify(email.result));assert.equal(email.result.customer.balanceSantim,0);
 assert.equal(email.result.customer.identityType,'email');
 const emailAgain=await customerAction('emailBuyer','wallet-register',{name:'Verified Email Customer',contactPhone:'0711222333'});
 assert.equal(emailAgain.status,200);assert.equal(emailAgain.result.customer.balanceSantim,0);
 const takeover=await customerAction('emailClone','wallet-register',{name:'Impostor',contactPhone:'0799999999'});
 assert.equal(takeover.status,409);
 for(const adminToken of ['general','assigned']){
  const denied=await customerAction(adminToken,'wallet-register',{name:'Administrator',contactPhone:'0911222333'});
  assert.equal(denied.status,403);assert.match(denied.result.error,/Administrator identities/i);
 }
 assert.equal((await db.collection('walletAccounts').where('uid','==',profiles.emailBuyer.uid).get()).size,1);
});
test('only General Admin can update the central receiving account and changes are audited',async()=>{
 const denied=await adminAction('assigned','wallet-receiving-account-set',{account:'1000000000009',holderName:'Changed Holder'});
 assert.equal(denied.status,403);
 const saved=await adminAction('general','wallet-receiving-account-set',{account:walletAccount,holderName:'Synthetic Company'});
 assert.equal(saved.status,200,JSON.stringify(saved.result));
 const config=(await db.collection('companyWalletConfig').doc('tigray-lottery').get()).data();
 assert.equal(config.receivingAccount,walletAccount);assert.equal(config.updatedBy,profiles.general.uid);
 const audits=await db.collection('walletFinancialAudits').where('operation','==','wallet_receiving_account_updated').get();
 assert.equal(audits.size,1);
});
test('unreadable receipts report that nothing was submitted without creating a deposit',async()=>{
 const unreadable=await customerAction('buyer','wallet-deposit',depositBody('buyer','unreadable receipt'));
 assert.equal(unreadable.status,400);assert.match(unreadable.result.error,/Deposit not submitted/);
 assert.equal((await db.collection('depositRequests').where('uid','==',profiles.buyer.uid).get()).empty,true);
});
test('100 ETB minimum, pending deposit, repeat RF idempotency and customer separation',async()=>{
 const small=await customerAction('buyer','wallet-deposit',depositBody('buyer','FTAPIEMUTOOLOW01','99.99','Synthetic One'));
 assert.equal(small.status,400);
 const accepted=await customerAction('buyer','wallet-deposit',depositBody('buyer','FTAPIEMUPENDING01','100','Synthetic One'));
 assert.equal(accepted.status,202,JSON.stringify(accepted.result));
 depositId=accepted.result.depositId;
 assert.equal(accepted.result.automaticCredit,false);
 assert.equal(providerCalls,0,'Automatic approval starts disabled even for a readable receipt');
 const repeated=await customerAction('buyer','wallet-deposit',depositBody('buyer','FTAPIEMUPENDING01','100','Synthetic One'));
 assert.equal(repeated.status,202);assert.equal(repeated.result.created,false);
 const stolen=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUPENDING01','100','Synthetic Other'));
 assert.equal(stolen.status,409);
 const summary=await customerAction('buyer','wallet-summary');
 assert.equal(summary.status,200);assert.equal(summary.result.balanceSantim,0);
 assert.ok(summary.result.deposits.some(x=>x.id===depositId&&x.status==='pending'));
 const otherSummary=await customerAction('other','wallet-summary');
 assert.equal(otherSummary.status,200);
 assert.ok(!otherSummary.result.deposits.some(x=>x.id===depositId));
});
test('admin HTTP routes allow a single GM attestation of the exact amount without sender details',async()=>{
 const anon=await adminAction('','wallet-finance-summary');
 assert.equal(anon.status,401);
 const lotteryAdmin=await adminAction('assigned','wallet-finance-summary');
 assert.equal(lotteryAdmin.status,200);
 assert.equal(lotteryAdmin.result.deposits.length,0);
 const adminApproval=await adminAction('assigned','wallet-deposit-approve',{depositId});
 assert.equal(adminApproval.status,403);
 const review={depositId,reviewAttestation:'gm_independent_review',reviewedAmountSantim:10000,reviewedStatus:'pending'};
 const wrong=await adminAction('general','wallet-deposit-approve',{...review,reviewedAmountSantim:9999});
 assert.equal(wrong.status,409);
 const unconfirmed=await adminAction('general','wallet-deposit-approve',{...review,reviewAttestation:null});
 assert.equal(unconfirmed.status,409);
 const approved=await adminAction('general','wallet-deposit-approve',review);
 assert.equal(approved.status,200,JSON.stringify(approved.result));assert.equal(approved.result.credited,true);
 const repeated=await adminAction('general','wallet-deposit-approve',review);
 assert.equal(repeated.status,200);assert.equal(repeated.result.alreadyProcessed,true);
 const summary=await customerAction('buyer','wallet-summary');
 assert.equal(summary.result.balanceSantim,10000);
 assert.equal(summary.result.ledger.filter(x=>x.type==='deposit_credit').length,1);
 const audit=(await db.collection('walletFinancialAudits').doc('deposit_'+depositId+'_credit').get()).data();
 assert.equal(audit.reviewAttestation,'gm_independent_review');
 assert.equal(audit.receivingAccount,walletAccount);
 assert.equal(audit.actorId,profiles.general.uid);
 assert.equal(audit.payerName,undefined);
});
test('manual rejection is General Admin only, audited, and cannot create a payment claim or wallet credit',async()=>{
 const reference='FTAPIEMUMANREJECT01';
 const submitted=await customerAction('other','wallet-deposit',depositBody('other',reference));
 const rejectedId=submitted.result.depositId;
 assert.equal(submitted.status,202);
 const reject={depositId:rejectedId,reason:'Payment could not be verified independently.'};
 assert.equal((await adminAction('assigned','wallet-deposit-reject',reject)).status,403);
 assert.equal((await adminAction('general','wallet-deposit-reject',{...reject,reason:''})).status,400);
 assert.equal((await adminAction('general','wallet-deposit-reject',reject)).status,200);
 assert.equal((await adminAction('general','wallet-deposit-approve',{
  depositId:rejectedId,reviewAttestation:'gm_independent_review',reviewedAmountSantim:10000,reviewedStatus:'rejected'
 })).status,409);
 const audit=(await db.collection('walletFinancialAudits').doc('deposit_'+rejectedId+'_manual_rejection').get()).data();
 assert.equal(audit.actorId,profiles.general.uid);
 assert.equal(audit.reason,reject.reason);
 assert.equal((await paymentClaimRef(db,reference).get()).exists,false);
 assert.equal((await db.collection('walletLedger').doc(rejectedId+'_credit').get()).exists,false);
});
test('General Admin can review credited deposits and customer balances, while other roles cannot',async()=>{
 const anonymous=await adminAction('','wallet-deposit-history');
 assert.equal(anonymous.status,401);
 for(const role of ['assigned','unrelated']){
  const deposits=await adminAction(role,'wallet-deposit-history');
  const balances=await adminAction(role,'wallet-customer-balances');
  assert.equal(deposits.status,403);
  assert.equal(balances.status,403);
 }
 const deposits=await adminAction('general','wallet-deposit-history');
 assert.equal(deposits.status,200,JSON.stringify(deposits.result));
 const credited=deposits.result.rows.find(row=>row.id===depositId);
 assert.ok(credited,'approved deposit should remain visible after pending approval');
 assert.equal(credited.amountSantim,10000);
 assert.equal(credited.status,'credited');
 assert.equal(credited.name,'Synthetic One');
 assert.equal(credited.reference,'FTAPIEMUPENDING01');
 assert.equal(typeof credited.creditedAt,'string');
 assert.ok(!deposits.result.rows.some(row=>row.status==='pending'));
 const balances=await adminAction('general','wallet-customer-balances');
 assert.equal(balances.status,200,JSON.stringify(balances.result));
 const wallet=balances.result.rows.find(row=>row.uid===profiles.buyer.uid);
 assert.ok(wallet);
 assert.equal(wallet.balanceSantim,10000);
 assert.equal(wallet.name,'Synthetic One');
 assert.equal(wallet.phone,'0911111115');
 const badCursor=await adminAction('general','wallet-customer-balances',{cursor:'%invalid'});
 assert.equal(badCursor.status,400);
});

test('General Admin customer balances are paginated with stable, nonoverlapping cursors',async()=>{
 const synthetic=Array.from({length:24},(_,i)=>'history-page-'+String(i).padStart(2,'0'));
 const batch=db.batch();
 for(const uid of synthetic){
  batch.set(db.collection('walletAccounts').doc('tigray-lottery_'+uid),{
   companyId:'tigray-lottery',uid,balanceSantim:1234,updatedAt:new Date()
  });
  batch.set(db.collection('customerProfiles').doc(uid),{
   companyId:'tigray-lottery',uid,name:'Synthetic '+uid,phone:'0910000000'
  });
 }
 await batch.commit();
 const first=await adminAction('general','wallet-customer-balances');
 assert.equal(first.status,200,JSON.stringify(first.result));
 assert.equal(first.result.rows.length,20);
 assert.ok(first.result.nextCursor);
 const second=await adminAction('general','wallet-customer-balances',{cursor:first.result.nextCursor});
 assert.equal(second.status,200,JSON.stringify(second.result));
 assert.ok(second.result.rows.length>0);
 assert.equal(second.result.nextCursor,null);
 const combined=[...first.result.rows,...second.result.rows];
 assert.equal(new Set(combined.map(row=>row.id)).size,combined.length);
 assert.ok(combined.some(row=>row.name==='Synthetic history-page-23'));
 const missing=await adminAction('general','wallet-customer-balances',{cursor:'nonexistent_cursor'});
 assert.equal(missing.status,400);
});
test('HTTP wallet purchase is atomic and idempotent, rejects insufficient funds',async()=>{
 const insufficient=await customerAction('buyer','wallet-purchase',{
  lotteryId:'api-test-lottery',requestKey:'too-expensive',quantity:5
 });
 assert.equal(insufficient.status,409);
 const a=await customerAction('buyer','wallet-purchase',{
  lotteryId:'api-test-lottery',requestKey:'order-one',quantity:2
 });
 assert.equal(a.status,200,JSON.stringify(a.result));firstPurchase=a.result.requestId;
 assert.equal(a.result.ticketNumbers.length,2);assert.equal(a.result.balanceSantim,5000);
 const repeated=await customerAction('buyer','wallet-purchase',{
  lotteryId:'api-test-lottery',requestKey:'order-one',quantity:2
 });
 assert.equal(repeated.status,200);assert.equal(repeated.result.alreadyProcessed,true);
 const mismatched=await customerAction('buyer','wallet-purchase',{
  lotteryId:'api-test-lottery',requestKey:'order-one',quantity:3
 });
 assert.equal(mismatched.status,409);
 const b=await customerAction('buyer','wallet-purchase',{
  lotteryId:'api-test-lottery',requestKey:'order-two',quantity:1
 });
 assert.equal(b.status,200);secondPurchase=b.result.requestId;
 assert.equal((await customerAction('buyer','wallet-summary')).result.balanceSantim,2500);
});
test('assigned Lottery Admin sees only assigned finances and cannot record settlements',async()=>{
 const assigned=await adminAction('assigned','wallet-finance-summary');
 assert.equal(assigned.status,200);
 assert.ok(assigned.result.obligations.some(x=>x.requestId===firstPurchase));
 const unrelated=await adminAction('unrelated','wallet-finance-summary');
 assert.equal(unrelated.status,200);assert.equal(unrelated.result.obligations.length,0);
 const denied=await adminAction('assigned','wallet-settle',{obligationId:firstPurchase,amountSantim:2000});
 assert.equal(denied.status,403);
});
test('GM partial settlement is audited; refunds are denied after partial settlement',async()=>{
 const transfer={obligationId:firstPurchase,amountSantim:2000,reference:'SETTLEAPIEMUL01',
  reviewAttestation:'gm_independent_review',receivingAccount:'1000000000001',
  receivingOwner:'Synthetic Lottery Owner',transactionDate:new Date().toISOString(),
  reviewNote:'Independent synthetic transfer review for lottery owner'};
 const settle=await adminAction('general','wallet-settle',transfer);
 assert.equal(settle.status,200,JSON.stringify(settle.result));assert.equal(settle.result.remainingSantim,3000);
 const retry=await adminAction('general','wallet-settle',transfer);
 assert.equal(retry.status,200);assert.equal(retry.result.alreadyProcessed,true);
 const cannotRefund=await adminAction('general','wallet-refund',{
  requestId:firstPurchase,reason:'Attempt post-settlement cancellation'
 });
 assert.equal(cannotRefund.status,409);
 const wallet=(await customerAction('buyer','wallet-summary')).result;
 assert.equal(wallet.balanceSantim,2500);
});
test('a separate unsettled purchase is refunded once, preserving cancelled ticket records',async()=>{
 const cancelled=await adminAction('general','wallet-refund',{
  requestId:secondPurchase,reason:'Synthetic buyer cancellation'
 });
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.result));
 const replay=await adminAction('general','wallet-refund',{
  requestId:secondPurchase,reason:'Synthetic buyer cancellation'
 });
 assert.equal(replay.status,200);assert.equal(replay.result.alreadyProcessed,true);
 const req=(await db.collection('ticketRequests').doc(secondPurchase).get()).data();
 assert.equal(req.status,'cancelled');
 const ticket=(await db.collection('tickets').doc('api-test-lottery_'+req.ticketNumbers[0]).get()).data();
 assert.equal(ticket.status,'cancelled');
 assert.equal((await customerAction('buyer','wallet-summary')).result.balanceSantim,5000);
});
test('an uncertain receiver remains pending and repeat submission does not call the provider again',async()=>{
 enableSyntheticAuto();
 try{
  const first=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUUNCERTAIN01','100','Synthetic Other'));
  assert.equal(first.status,202,JSON.stringify(first.result));
  assert.equal(first.result.automaticCredit,false);
  assert.ok(first.result.automaticReviewReasons.includes('provider_account_check_not_established'));
  const second=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUUNCERTAIN01','100','Synthetic Other'));
  assert.equal(second.status,202);assert.equal(second.result.created,false);
  assert.equal(providerCalls,1,'Duplicate RF must not invoke Check.et twice');
  assert.equal((await db.collection('walletAccounts').doc('tigray-lottery_'+profiles.other.uid).get()).data().balanceSantim,0);
  assert.equal((await db.collection('walletDepositVerificationAttempts').doc(first.result.depositId).get()).data().state,'manual_review');
 }finally{
  disableSyntheticAuto();
 }
});

test('automatic receipt verification credits once and confirmed insufficient amount rejects without consuming a claim',async()=>{
 enableSyntheticAuto();
 try{
  const credited=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUAUTOAPPROVE01','100','Synthetic Other'));
  assert.equal(credited.status,200,JSON.stringify(credited.result));assert.equal(credited.result.automaticCredit,true);
  const attempt=(await db.collection('walletDepositVerificationAttempts').doc(credited.result.depositId).get()).data();
  const audit=(await db.collection('walletFinancialAudits').doc('deposit_'+credited.result.depositId+'_credit').get()).data();
  assert.equal(attempt.providerResult.receiverAccountStatus,'masked_unverifiable');
  assert.equal(attempt.fingerprint,audit.verificationFingerprint);
  assert.equal((await customerAction('other','wallet-summary')).result.balanceSantim,10000);
  const callsAfterCredit=providerCalls;
  const replay=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUAUTOAPPROVE01','100','Synthetic Other'));
  assert.equal(replay.status,409);assert.match(replay.result.error,/already been used/i);
  assert.equal(providerCalls,callsAfterCredit,'Consumed receipt reference must be rejected before another provider call');
  assert.equal((await db.collection('walletLedger').where('uid','==',profiles.other.uid).get()).docs.filter(x=>x.data().type==='deposit_credit').length,1);
  const rejected=await customerAction('other','wallet-deposit',depositBody('other','FTAPIEMUAUTOREJECT01','100','Synthetic Other'));
  assert.equal(rejected.status,200,JSON.stringify(rejected.result));assert.equal(rejected.result.status,'rejected');
  const rejectedDoc=(await db.collection('depositRequests').doc(rejected.result.depositId).get()).data();
  assert.equal(rejectedDoc.status,'rejected');assert.equal(rejectedDoc.rejectionCode,'amount_mismatch');
  assert.equal((await paymentClaimRef(db,'FTAPIEMUAUTOREJECT01').get()).exists,false);
 }finally{
  disableSyntheticAuto();
 }
});
test('wrong receivers, provider duplicates and racing permanent claims never create a wallet credit',async()=>{
 enableSyntheticAuto();
 try{
  for(const [reference,code] of [['FTAPIEMUAUTOWRONG01','account_mismatch'],['FTAPIEMUAUTODUPLICATE01','duplicate'],['FTAPIEMUAUTORACE01','duplicate']]){
   const response=await customerAction('buyer','wallet-deposit',depositBody('buyer',reference));
   assert.equal(response.status,200,JSON.stringify(response.result));assert.equal(response.result.status,'rejected');
   const id=response.result.depositId;
   const deposit=(await db.collection('depositRequests').doc(id).get()).data();
   assert.equal(deposit.rejectionCode,code);
   if(code==='account_mismatch'){
    assert.equal(deposit.verificationEvidence.reference,reference);
    assert.equal(deposit.verificationEvidence.provider.reportedTransactionNumber,'V2 Alternate receipt ID');
    assert.equal(deposit.verificationEvidence.receiptMismatch,true);
    assert.ok(receiptFiles.has(deposit.proofPath));
   }
   assert.equal((await db.collection('walletFinancialAudits').doc('deposit_'+id+'_rejected').get()).data().reasonCode,code);
   const claim=await paymentClaimRef(db,reference).get();
   assert.equal(claim.data()?.requestId,reference==='FTAPIEMUAUTORACE01'?'direct-ticket-won-race':undefined);
   assert.equal((await db.collection('walletLedger').doc(id+'_credit').get()).exists,false);
  }
 }finally{
  disableSyntheticAuto();
 }
});
test('wallet cutover fails closed and a missing-reference rejection must still bind to the unchanged original receipt',async()=>{
 const callsBefore=providerCalls;
 process.env.WALLET_AUTO_DEPOSITS_ENABLED='true';
 try{
  const inactive=await customerAction('emailBuyer','wallet-deposit',depositBody('emailBuyer','FTAPIEMUNOCUTOVER01'));
  assert.equal(inactive.status,202);
  assert.equal(providerCalls,callsBefore);
  assert.equal((await db.collection('walletDepositVerificationAttempts').doc(inactive.result.depositId).get()).exists,false);
  enableSyntheticAuto();
  const historical=await customerAction('emailBuyer','wallet-deposit',depositBody('emailBuyer','FTAPIEMUPRECUTOVER01'));
  assert.equal(historical.status,202);
  assert.ok(historical.result.automaticReviewReasons.includes('payment_or_deposit_before_cutover'));
  const wrong=await customerAction('emailBuyer','wallet-deposit',depositBody('emailBuyer','FTAPIEMUAUTOWRONG02'));
  assert.equal(wrong.result.status,'rejected');
  const saved=(await db.collection('depositRequests').doc(wrong.result.depositId).get()).data();
  assert.equal(saved.verificationEvidence.reference,'FTAPIEMUAUTOWRONG02');
  assert.equal(saved.verificationEvidence.provider.reportedTransactionNumber,'');
  assert.ok(receiptFiles.has(saved.proofPath));
  const changed=await customerAction('emailBuyer','wallet-deposit',depositBody('emailBuyer','FTAPIEMUCHANGEFILE01'));
  assert.equal(changed.status,202);
  assert.equal((await db.collection('walletDepositVerificationAttempts').doc(changed.result.depositId).get()).data().state,'manual_review');
  assert.equal((await db.collection('walletFinancialAudits').doc('deposit_'+changed.result.depositId+'_rejected').get()).exists,false);
  assert.equal((await paymentClaimRef(db,'FTAPIEMUCHANGEFILE01').get()).exists,false);
 }finally{disableSyntheticAuto();}
});

test('wallet Check.et diagnostics require General Admin, explicit confirmation, and never credit money',async()=>{
 const before=(await db.collection('walletAccounts').doc('tigray-lottery_'+profiles.buyer.uid).get()).data().balanceSantim;
 const anonymous=await adminAction('','wallet-deposit-diagnose',{depositId,confirmProviderCall:true});
 assert.equal(anonymous.status,401);
 const lotteryAdmin=await adminAction('assigned','wallet-deposit-diagnose',{depositId,confirmProviderCall:true});
 assert.equal(lotteryAdmin.status,403);
 const unconfirmed=await adminAction('general','wallet-deposit-diagnose',{depositId});
 assert.equal(unconfirmed.status,400);
 const badId=await adminAction('general','wallet-deposit-diagnose',{depositId:'../../bad',confirmProviderCall:true});
 assert.equal(badId.status,400);
 const startCalls=providerCalls;
 const result=await adminAction('general','wallet-deposit-diagnose',{depositId,confirmProviderCall:true});
 assert.equal(result.status,200,JSON.stringify(result.result));
 assert.equal(providerCalls,startCalls+1);
 assert.equal(result.result.diagnostic.verified,true);
 assert.equal(result.result.diagnostic.meetsAutomaticPaymentChecks,false);
 assert.ok(result.result.diagnostic.blockingReasons.includes('payment_or_deposit_before_cutover'));
 assert.equal(result.result.diagnostic.payerNameMatches,undefined);
 assert.equal((await db.collection('walletAccounts').doc('tigray-lottery_'+profiles.buyer.uid).get()).data().balanceSantim,before);
 const replay=await adminAction('general','wallet-deposit-diagnose',{depositId,confirmProviderCall:true});
 assert.equal(replay.status,429);
 assert.equal(providerCalls,startCalls+1,'Repeated diagnostic must not spend another Check.et call');
 const audit=(await db.collection('walletDepositChecketDiagnostics').doc(depositId).get()).data();
 assert.equal(audit.lastCheckedBy,profiles.general.uid);
});
