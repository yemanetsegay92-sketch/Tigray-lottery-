'use strict';
const {createHash}=require('node:crypto');
const {normalizePaymentReference}=require('./payment-claims');
const {providerRejection}=require('./cbe-auto-rejection');
const {evaluateAutoPayment,nameKey}=require('./cbe-auto-eligibility');
const {cutoverMs,timeMs}=require('./cbe-auto-cutover');

function walletCutoverMs(env=process.env){
 return cutoverMs({LOTTERY_CBE_AUTO_APPROVAL_START_AT:env.WALLET_CBE_AUTO_DEPOSIT_START_AT});
}
function automaticDepositEnabled(env=process.env,now=Date.now()){
 return env.WALLET_AUTO_DEPOSITS_ENABLED==='true'&&now>=walletCutoverMs(env);
}
function receivingAccountMatches(deposit,receiver){
 const account=receiver?.account,holder=nameKey(receiver?.holderName);
 return Boolean(/^\d{8,30}$/.test(account||'')&&account!=='1000000000000'&&
  account===deposit.receivingAccount&&holder&&holder===nameKey(deposit.receivingOwner));
}
function depositCreatedAt(deposit){
 return timeMs(deposit?.createdAt??new Date(deposit?.createdAtMs));
}
function receiptFingerprint(depositId,deposit){
 const {reference,uid,companyId,amountSantim,receivingAccount,receivingOwner,proofPath,proofMime,proofBytes,proofSha256,receiptExtraction}=deposit;
 if(typeof proofPath!=='string'||!proofPath.startsWith('payment-proofs/wallet_'+uid+'/')||
  !['application/pdf','image/jpeg','image/png','image/webp'].includes(proofMime)||
  !Number.isSafeInteger(proofBytes)||proofBytes<16||!/^[a-f0-9]{64}$/.test(proofSha256||'')||
  !/^FT[A-Z0-9]{8,30}$/.test(reference||'')||receiptExtraction?.ok!==true||receiptExtraction.reference!==reference)
  return '';
 return createHash('sha256').update(JSON.stringify(['WALLET-CBE-RECEIPT-V1',depositId,companyId,uid,reference,
  amountSantim,receivingAccount,receivingOwner,depositCreatedAt(deposit),proofPath,proofMime,proofBytes,proofSha256])).digest('hex');
}
function assessAutomaticDeposit({deposit,provider,receiver,cutoff=walletCutoverMs(),now=Date.now(),claimStatus='unused'}){
 const reference=normalizePaymentReference(deposit.reference);
 const expected=deposit.amountSantim/100;
 const createdAt=depositCreatedAt(deposit),paidAt=timeMs(provider?.transactionDate);
 const purchase={status:deposit.status,reference,total:expected,createdAt:new Date(createdAt)};
 const lottery={status:'active',paymentAccounts:[{bank:'CBE',number:receiver?.account,holderName:receiver?.holderName}]};
 const {reasons}=evaluateAutoPayment({purchase,lottery,verification:provider,duplicate:{claimStatus},nowMs:now});
 if(!receivingAccountMatches(deposit,receiver)||provider?.strictReceiverMatchRequested!==true||
  provider?.providerReceiverCheck!=='match')reasons.push('receiver_unverified');
 if(provider?.providerDuplicate!==false)reasons.push('payment_not_final');
 if(!Number.isSafeInteger(deposit.amountSantim)||provider?.amount!==expected||provider?.currency!=='ETB')reasons.push('amount_mismatch');
 if(!/^FT[A-Z0-9]{8,30}$/.test(reference)||normalizePaymentReference(provider?.reportedTransactionNumber)!==reference)
  reasons.push('reference_mismatch');
 if(!Number.isFinite(cutoff)||cutoff>now||!(createdAt>=cutoff)||!(paidAt>=cutoff))reasons.push('payment_or_deposit_before_cutover');
 if(reasons.length)return {eligible:false,reasons};
 return {eligible:true,reasons:[],evidence:{bank:'cbe',completed:true,receiverVerified:true,
  referenceVerified:true,verifiedAmountSantim:deposit.amountSantim,currency:'ETB',verificationMethod:'official',
  customerUid:deposit.uid,verificationPolicy:'receipt_based_v1',transactionDate:provider.transactionDate,
  providerVerificationMethod:provider.verificationMethod,receiverAccountStatus:provider.receiverAccountStatus,
  receivingAccount:deposit.receivingAccount,receivingOwner:deposit.receivingOwner,reference}};
}
const duplicateDepositRejection={code:'duplicate',reason:'This payment reference has already been used.'};
const wrongAccountReason='This payment was not sent to the dedicated wallet receiving account.';
function automaticDepositRejection({deposit,provider,receiptBound=false,cutoff=walletCutoverMs(),now=Date.now()}){
 if(!Number.isFinite(cutoff)||cutoff>now||!(depositCreatedAt(deposit)>=cutoff))return null;
 if(receiptBound&&provider?.bank==='cbe'&&provider.inputMethod===(deposit.proofMime==='application/pdf'?'pdf':'image')&&
  provider.strictReceiverMatchRequested===true&&provider.providerHttpStatus===422&&provider.providerCode==='account_mismatch'&&
  provider.providerSuccess===false&&provider.verified===false&&provider.providerDuplicate!==true&&
  provider.providerReceiverCheck!=='match'&&provider.receiverAccountStatus!=='exact_match'){
  return {code:'account_mismatch',reason:wrongAccountReason,receiptMismatch:true};
 }
 if(!(timeMs(provider?.transactionDate)>=cutoff)||timeMs(provider.transactionDate)>now+5*60000)return null;
 const expectedAmount=deposit.amountSantim/100;
 const rejection=providerRejection({verification:provider,reference:deposit.reference,requiredAmount:expectedAmount});
 if(rejection?.code==='duplicate')return duplicateDepositRejection;
 if(['account_mismatch','receiver_mismatch'].includes(rejection?.code))
  return {code:rejection.code,reason:wrongAccountReason};
 if(rejection?.code==='amount_mismatch'&&provider.currency==='ETB'&&Number.isFinite(provider.amount)&&provider.amount>0)
  return {code:'amount_mismatch',reason:'The verified payment amount is less than the requested wallet deposit.'};
 return null;
}
module.exports={assessAutomaticDeposit,automaticDepositRejection,duplicateDepositRejection,automaticDepositEnabled,
 walletCutoverMs,depositCreatedAt,receivingAccountMatches,receiptFingerprint};
