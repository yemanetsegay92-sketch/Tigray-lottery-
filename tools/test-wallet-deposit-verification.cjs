'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assessAutomaticDeposit,automaticDepositRejection}=require('../lib/wallet-deposit-verification');
const receiver={account:'1000000004321',holderName:'Tigray Lottery PLC'};
const deposit={uid:'customer-1',reference:'FTVERIFY001',amountSantim:10000,legalName:'Customer One',
 receivingAccount:receiver.account,receivingOwner:receiver.holderName};
const provider={verified:true,exists:true,providerDuplicate:false,bank:'cbe',reportedBank:'cbe',status:'completed',
 verificationMethod:'official',reportedTransactionNumber:deposit.reference,amount:100,currency:'ETB',
 providerCbeAccountCheck:true,strictReceiverMatchRequested:true,providerReceiverCheck:'match',
 providerCheckStatus:'pass',providerAmountCheck:'match',receiverAccountStatus:'exact_match',receiverName:'Tigray Lottery PLC',
 transactionDate:new Date().toISOString()};
const input={deposit,provider,receiver,providerReceiverAccountAssurance:true};
const assess=change=>assessAutomaticDeposit({...input,provider:{...provider,...change}});
const reject=change=>automaticDepositRejection({deposit,provider:{...provider,...change}});
test('automatic deposit accepts a third-party payer or no payer name and binds credit to the requesting wallet',()=>{
 for(const change of [{payerName:'Different Account Holder'},{payerName:''},{verificationMethod:'mobile_api'}]){
  const result=assess(change);
  assert.equal(result.eligible,true);
  assert.equal(result.evidence.customerUid,deposit.uid);
  assert.equal(result.evidence.verificationPolicy,'receipt_based_v1');
  assert.equal(result.evidence.customerOwnershipVerified,undefined);
 }
});
test('failed, duplicate, wrong receiver, amount, reference, or stale deposits never auto credit',()=>{
 const cases=[
  {verified:false},{providerDuplicate:true},{status:'pending'},{amount:99},{amount:100.01},{amount:100.001},{currency:'USD'},
  {reportedTransactionNumber:'FTOTHER001'},{providerAmountCheck:null},{providerCheckStatus:'unknown'},
  {receiverName:'Different holder'},{providerCbeAccountCheck:false},{transactionDate:'2020-01-01T00:00:00Z'}
 ];
 for(const change of cases)assert.equal(assess(change).eligible,false);
 assert.equal(assessAutomaticDeposit({...input,providerReceiverAccountAssurance:false}).eligible,false);
 assert.equal(assessAutomaticDeposit({...input,receiver:{...receiver,account:'1000000014321'}}).eligible,false);
});
test('masked receipts require strict full-account provider assurance, not a suffix alone',()=>{
 const masked={receiverAccountStatus:'masked_unverifiable',maskedReceiverSuffix:'4321'};
 assert.equal(assess(masked).eligible,true);
 for(const change of [{providerCbeAccountCheck:false},{strictReceiverMatchRequested:false},
   {providerReceiverCheck:'unknown'},{maskedReceiverSuffix:'8888'},{receiverAccountStatus:'not_returned'}])
  assert.equal(assess({...masked,...change}).eligible,false);
});
test('only confirmed matching-reference duplicates, wrong accounts or short ETB payments auto reject',()=>{
 const duplicate={providerHttpStatus:409,providerCode:'duplicate',providerDuplicate:true};
 const wrong={providerHttpStatus:422,providerCode:'account_mismatch',receiverAccountStatus:'masked_suffix_mismatch'};
 const short={providerHttpStatus:422,providerCode:'amount_mismatch',providerAmountCheck:'lower',amount:99};
 assert.equal(reject(duplicate).code,'duplicate');
 assert.equal(reject(wrong).code,'account_mismatch');
 assert.equal(reject(short).code,'amount_mismatch');
 assert.equal(reject({receiverAccountStatus:'mismatch'}).code,'account_mismatch');
 for(const change of [{...duplicate,providerHttpStatus:200},{...wrong,reportedTransactionNumber:''},
   {...short,currency:'USD'},{...short,amount:101},{...short,amount:null},{verified:false,exists:false},
   {receiverName:'Different holder'},{amount:101}]){
  assert.equal(reject(change),null);
 }
});
