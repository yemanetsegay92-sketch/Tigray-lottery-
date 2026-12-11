'use strict';
const {normalizePaymentReference}=require('./payment-claims');
const {providerRejection}=require('./cbe-auto-rejection');
function nameKey(value){return String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();}
function assessAutomaticDeposit({deposit,provider,receiver,providerReceiverAccountAssurance=false}){
 const reasons=[];
 const expectedRef=normalizePaymentReference(deposit?.reference),reportedRef=normalizePaymentReference(provider?.reportedTransactionNumber);
 if(provider?.verified!==true||provider?.providerDuplicate===true)reasons.push('payment_not_final');
 if(provider?.bank!=='cbe'||provider?.reportedBank!=='cbe'||provider?.status!=='completed'||
   provider?.providerCheckStatus!=='pass'||!['official','mobile_api'].includes(provider?.verificationMethod))reasons.push('bank_status_unverified');
 if(!/^FT[A-Z0-9]{8,30}$/.test(expectedRef)||expectedRef!==reportedRef)reasons.push('reference_mismatch');
 if(!Number.isSafeInteger(deposit?.amountSantim)||deposit.amountSantim<=0||
   provider?.amount!==deposit.amountSantim/100||provider?.providerAmountCheck!=='match'||String(provider?.currency).toUpperCase()!=='ETB')reasons.push('amount_mismatch');
 if(!providerReceiverAccountAssurance||!/^\d{8,30}$/.test(receiver?.account||'')||
   receiver.account!==deposit?.receivingAccount||!nameKey(receiver.holderName)||
   nameKey(receiver.holderName)!==nameKey(deposit?.receivingOwner)||
   provider?.strictReceiverMatchRequested!==true||provider?.providerReceiverCheck!=='match'||provider?.providerCbeAccountCheck!==true||
   !['exact_match','masked_unverifiable'].includes(provider?.receiverAccountStatus)||
   (provider.receiverAccountStatus==='masked_unverifiable'&&provider.maskedReceiverSuffix&&
     !receiver.account.endsWith(provider.maskedReceiverSuffix))||
   nameKey(provider?.receiverName)!==nameKey(receiver?.holderName))reasons.push('receiver_unverified');
 const paidAt=Date.parse(String(provider?.transactionDate||''));
 if(!Number.isFinite(paidAt)||paidAt>Date.now()+5*60000||paidAt<Date.now()-7*86400000)reasons.push('date_unverified');
 if(reasons.length)return {eligible:false,reasons};
 return {eligible:true,reasons:[],evidence:{bank:'cbe',completed:true,receiverVerified:true,
  referenceVerified:true,verifiedAmountSantim:deposit.amountSantim,
  currency:'ETB',verificationMethod:'official',customerUid:deposit.uid,
  verificationPolicy:'receipt_based_v1',transactionDate:provider.transactionDate,
  providerVerificationMethod:provider.verificationMethod,receiverAccountStatus:provider.receiverAccountStatus,
  receivingAccount:receiver.account,receivingOwner:receiver.holderName,reference:expectedRef}};
}
const duplicateDepositRejection={code:'duplicate',reason:'This payment reference has already been used.'};
function automaticDepositRejection({deposit,provider}){
 const expectedAmount=deposit.amountSantim/100;
 const rejection=providerRejection({verification:provider,reference:deposit.reference,requiredAmount:expectedAmount});
 if(rejection?.code==='duplicate')return duplicateDepositRejection;
 const linkedPayment=provider?.verified===true&&provider.providerDuplicate===false&&provider.bank==='cbe'&&
   provider.reportedBank==='cbe'&&provider.status==='completed'&&/^FT[A-Z0-9]{8,30}$/.test(deposit.reference)&&
   normalizePaymentReference(provider.reportedTransactionNumber)===deposit.reference;
 const wrongReturnedAccount=linkedPayment&&['mismatch','masked_suffix_mismatch'].includes(provider.receiverAccountStatus);
 if(wrongReturnedAccount||['account_mismatch','receiver_mismatch'].includes(rejection?.code))
  return {code:rejection?.code||'account_mismatch',reason:'This payment was not sent to the dedicated wallet receiving account.'};
 const lowerVerifiedPayment=linkedPayment&&provider.providerAmountCheck==='lower';
 if((rejection?.code==='amount_mismatch'||lowerVerifiedPayment)&&provider.currency?.toUpperCase()==='ETB'&&
   Number.isFinite(provider.amount)&&provider.amount>0&&provider.amount<expectedAmount){
  return {code:'amount_mismatch',reason:'The verified payment amount is less than the requested wallet deposit.'};
 }
 return null;
}
module.exports={assessAutomaticDeposit,automaticDepositRejection,duplicateDepositRejection};
