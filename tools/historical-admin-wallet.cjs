'use strict';

const {makePaymentClaimId,normalizePaymentReference}=require('../lib/payment-claims');
const company='tigray-lottery';
const amount=10000;
const reviewKeys=['uid','depositId','reversalLedgerId','reversalAuditId','reviewTicket'];

function isHistoricalWalletReview(review){
 return !!review&&Object.keys(review).length===reviewKeys.length&&
  reviewKeys.every(key=>typeof review[key]==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(review[key]));
}

const belongs=(row,uid)=>row?.uid===uid&&row?.companyId===company;
const negativeAmount=row=>(row?.deltaSantim??row?.amountSantim)===-amount;
const matchingText=(value,other)=>typeof value==='string'&&value.trim().length>0&&value===other;

function linkedReversal(reversal,audit,{depositId,reversalLedgerId,reversalAuditId}){
 const deterministicId='test_reversal_'+depositId;
 if(reversalLedgerId===deterministicId&&reversalAuditId===deterministicId){
  const type='test_balance_reversal';
  return reversal.type===type&&audit.type===type&&audit.operation===type&&
   reversal.amountSantim===-amount&&audit.amountSantim===-amount&&
   matchingText(reversal.actorId,audit.actorId)&&matchingText(reversal.reason,audit.reason)&&
   [reversal,audit].every(row=>!Object.hasOwn(row,'evidenceId')&&!Object.hasOwn(row,'ledgerId'));
 }
 return reversal.evidenceId===reversalAuditId||audit.ledgerId===reversalLedgerId;
}

async function isReviewedHistoricalWallet(db,uid,review){
 if(!isHistoricalWalletReview(review)||review.uid!==uid)return false;
 const {depositId,reversalLedgerId,reversalAuditId}=review;
 const creditId=depositId+'_credit',creditAuditId='deposit_'+depositId+'_credit';
 if(creditId===reversalLedgerId||creditAuditId===reversalAuditId)return false;
 const [wallets,deposits,ledger,tickets,creditAuditDoc,reversalAuditDoc]=await Promise.all([
  db.collection('walletAccounts').where('uid','==',uid).limit(2).get(),
  db.collection('depositRequests').where('uid','==',uid).limit(2).get(),
  db.collection('walletLedger').where('uid','==',uid).limit(3).get(),
  db.collection('ticketRequests').where('uid','==',uid).limit(1).get(),
  db.collection('walletFinancialAudits').doc(creditAuditId).get(),
  db.collection('walletFinancialAudits').doc(reversalAuditId).get()
 ]);
 if(wallets.size!==1||deposits.size!==1||ledger.size!==2||!tickets.empty)return false;
 if(wallets.docs[0].id!==company+'_'+uid||deposits.docs[0].id!==depositId)return false;
 const wallet=wallets.docs[0].data(),deposit=deposits.docs[0].data();
 const credit=ledger.docs.find(doc=>doc.id===creditId)?.data();
 const reversal=ledger.docs.find(doc=>doc.id===reversalLedgerId)?.data();
 const creditAudit=creditAuditDoc.data(),reversalAudit=reversalAuditDoc.data();
 if(![wallet,deposit,credit,reversal,creditAudit,reversalAudit].every(row=>belongs(row,uid)))return false;
 if(wallet.balanceSantim!==0||deposit.status!=='credited'||deposit.amountSantim!==amount||deposit.evidenceId!==creditAuditId)return false;
 if(credit.type!=='deposit_credit'||credit.depositId!==depositId||credit.amountSantim!==amount||credit.evidenceId!==creditAuditId)return false;
 if(creditAudit.operation!=='deposit_credit'||creditAudit.depositId!==depositId||creditAudit.amountSantim!==amount)return false;
 if(!negativeAmount(reversal)||!negativeAmount(reversalAudit)||reversal.depositId!==depositId||reversalAudit.depositId!==depositId||
  !linkedReversal(reversal,reversalAudit,review))return false;
 const reference=normalizePaymentReference(deposit.reference),claimId=makePaymentClaimId(reference);
 if(!/^FT[A-Z0-9]{8,30}$/.test(reference)||normalizePaymentReference(creditAudit.reference)!==reference||!claimId)return false;
 const claim=(await db.collection('paymentClaims').doc(claimId).get()).data();
 return claim?.status==='consumed'&&claim.retention==='keep_after_lottery_cleanup'&&
  claim.lotteryId==='WALLET_DEPOSIT'&&claim.requestId===depositId&&claim.normalizedReference===reference;
}

module.exports={isHistoricalWalletReview,isReviewedHistoricalWallet};
