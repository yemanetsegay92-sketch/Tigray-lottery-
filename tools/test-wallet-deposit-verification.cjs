'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assessAutomaticDeposit,automaticDepositRejection,automaticDepositEnabled,walletCutoverMs}=require('../lib/wallet-deposit-verification');
const {inspectRequest}=require('../lib/cbe-auto-worker');
const {verifyCheckEtPayment}=require('../lib/checket-verify');
const day=86400000,now=Date.now(),createdAt=new Date(now-3000),cutoff=new Date(now-30*day);
const reference='FTPARITY0001';
const receiver={account:'1000123456789',holderName:'Mahliet Tsegay-Gidey'};
const deposit={uid:'wallet-customer',status:'pending',reference,createdAt,amountSantim:10000,legalName:'Customer One',
 receivingAccount:receiver.account,receivingOwner:receiver.holderName,proofMime:'application/pdf'};
const purchase={lotteryId:'synthetic-cbe',status:'pending',createdAt,reference,total:100,quantity:1,
 proofPath:'payment-proofs/synthetic-cbe/fixture.pdf',proofMime:'application/pdf',receiptExtraction:{ok:true,reference}};
const lottery={status:'active',approvalMode:'automatic',paymentAccounts:[{bank:'CBE',number:receiver.account,holderName:receiver.holderName}]};
const env={VERCEL_ENV:'production',LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',
 LOTTERY_CBE_AUTO_APPROVAL_START_AT:cutoff.toISOString(),CHECK_ET_API_KEY:'synthetic',
 LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'A'.repeat(32)};
const receiptFile={mime:deposit.proofMime,buffer:Buffer.from('%PDF-synthetic wallet and lottery parity receipt')};
const confirmedReceipt={receiver_account:'1*****6789',receiver_name:'Mrs. Mahliet Tsegay Gidey',payer_name:'A Different Payer',
 amount:100,currency:'ETB',status:'completed',transaction_date:new Date(now-10*day).toISOString()};
function response({receipt={},checks={},data={},body={}}={}){
 return {success:true,exists:true,duplicate:false,code:'verified',checks:{status:'pass',receiver:'match',amount:'match',...checks},
  data:{bank:'cbe',verification_method:'official',transaction_number:reference,...data,receipt:{...confirmedReceipt,...receipt}},...body};
}
function directDb(){
 const docs={
  ticketRequests:purchase,lotteries:lottery,autoApprovalActivations:{version:1,enabled:true,account:receiver.account,holderKey:'MAHLIET TSEGAY GIDEY'},
  autoPaymentQueue:{state:'processing'}
 };
 return {collection:name=>({
  doc:()=>({get:async()=>({exists:!!docs[name],data:()=>docs[name]}),update:async()=>{}}),
  where:()=>({limit:()=>({get:async()=>({docs:[],size:0})})})
 })};
}
async function compare(httpStatus,raw,expected){
 const verify=async input=>verifyCheckEtPayment(input,{apiKey:'synthetic',fetchImpl:async(url,request)=>{
  assert.equal(request.body.get('require_receiver_match'),'1');
  assert.equal(request.body.get('account_number'),receiver.account);
  assert.equal(request.body.get('transaction_number'),null);
  assert.deepEqual(Buffer.from(await request.body.get('receipt_file').arrayBuffer()),receiptFile.buffer);
  return {status:httpStatus,json:async()=>raw};
 }});
 const payment=await verify({bank:'cbe',accountNumber:receiver.account,expectedAmount:100,receiptFile});
 const direct=await inspectRequest(directDb(),'fixture',{env,verify,readReceipt:async()=>receiptFile,
  evidenceStore:{readSavedEvidence:async()=>({status:'absent'}),markProviderAttempt:async()=>{},
   saveVerifiedEvidence:async()=>({fingerprint:'synthetic',verifiedAt:now})}});
 const input={deposit,provider:payment,receiver,cutoff:cutoff.getTime(),now};
 const rejection=automaticDepositRejection({...input,receiptBound:true});
 const wallet=assessAutomaticDeposit(input);
 const normalized=direct.decision==='reject'?direct.rejection.code:direct.decision;
 assert.equal(normalized,expected);
 assert.equal(rejection?.code||(wallet.eligible?'eligible':'manual_review'),expected);
 return {wallet,payment,rejection};
}
test('same masked receipt and normalized receiver work on both paths, with a different or absent payer',async()=>{
 for(const receipt of [{},{payer_name:''},{receiver_account:'1*****9'}]){
  const {wallet}=await compare(200,response({receipt}),'eligible');
  assert.equal(wallet.evidence.customerUid,deposit.uid);
  assert.equal(wallet.evidence.customerOwnershipVerified,undefined);
 }
});
test('same HTTP 422 wrong-account original file rejects despite missing or different provider references',async()=>{
 for(const reported of ['', 'V2 Different receipt ID']){
  const {payment,rejection}=await compare(422,response({
   body:{success:false,exists:false,code:'account_mismatch'},data:{transaction_number:reported},
   receipt:{receiver_account:'',transaction_date:null},checks:{status:'unknown',receiver:'unknown'}
  }),'account_mismatch');
  assert.equal(rejection.receiptMismatch,true);
  assert.equal(automaticDepositRejection({deposit,provider:payment,cutoff:cutoff.getTime()}),null);
  for(const change of [{providerReceiverCheck:'match'},{receiverAccountStatus:'exact_match'},{inputMethod:'reference'}])
   assert.equal(automaticDepositRejection({deposit,provider:{...payment,...change},receiptBound:true,cutoff:cutoff.getTime()}),null);
 }
});
test('same duplicate and short ETB responses reject, while inconsistent or unknown payments stay pending',async()=>{
 await compare(409,response({body:{success:false,code:'duplicate',duplicate:true}}),'duplicate');
 await compare(422,response({body:{success:false,code:'amount_mismatch'},receipt:{amount:99},checks:{amount:'lower'}}),'amount_mismatch');
 await compare(404,response({body:{success:false,exists:false,code:'not_found'}}),'manual_review');
 for(const mutation of [{receipt:{receiver_account:'1*****0000'}},{receipt:{receiver_name:'Different Holder'}},
  {checks:{receiver:'unknown'}},{receipt:{amount:100.01},checks:{amount:'higher'}},{receipt:{status:'pending'}},
  {receipt:{transaction_date:new Date(now-31*day).toISOString()}},{receipt:{transaction_date:new Date(now+day).toISOString()}}])
  await compare(200,response(mutation),'manual_review');
});
test('wallet activation needs its own explicit timezone-aware cutoff and flag',()=>{
 const config={WALLET_AUTO_DEPOSITS_ENABLED:'true',WALLET_CBE_AUTO_DEPOSIT_START_AT:cutoff.toISOString()};
 assert.equal(automaticDepositEnabled(config,now),true);
 assert.equal(automaticDepositEnabled({...config,WALLET_AUTO_DEPOSITS_ENABLED:'false'},now),false);
 assert.equal(automaticDepositEnabled(config,cutoff.getTime()-1),false);
 assert.equal(walletCutoverMs(env),NaN);
 assert.equal(automaticDepositEnabled({...config,WALLET_CBE_AUTO_DEPOSIT_START_AT:'2026-01-01T12:00'},now),false);
});
