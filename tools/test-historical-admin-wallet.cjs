'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inspectCutover}=require('./admin-cutover-preflight.cjs');
const {makePaymentClaimId}=require('../lib/payment-claims');

const uid='fixture-general';
const companyId='tigray-lottery';
const reference='FTFIXTURE12345';
const review={uid,depositId:'dep',reversalLedgerId:'reverse',reversalAuditId:'reverse-audit',reviewTicket:'REVIEW-1'};

function fixture(){
 const walletRow=data=>({uid,companyId,...data});
 const documents={
  users:{[uid]:{email:'fixture@example.test',role:'generalAdmin',lotteryIds:[]}},
  customerProfiles:{[uid]:{uid}},
  walletAccounts:{[companyId+'_'+uid]:walletRow({balanceSantim:0})},
  depositRequests:{dep:walletRow({amountSantim:10000,status:'credited',evidenceId:'deposit_dep_credit',reference})},
  walletLedger:{dep_credit:walletRow({type:'deposit_credit',depositId:'dep',amountSantim:10000,evidenceId:'deposit_dep_credit'}),
   reverse:walletRow({type:'test_reversal',depositId:'dep',deltaSantim:-10000,evidenceId:'reverse-audit'})},
  walletFinancialAudits:{deposit_dep_credit:walletRow({operation:'deposit_credit',depositId:'dep',amountSantim:10000,reference}),
   'reverse-audit':walletRow({operation:'test_reversal',depositId:'dep',amountSantim:-10000})},
  paymentClaims:{[makePaymentClaimId(reference)]:{status:'consumed',retention:'keep_after_lottery_cleanup',
   lotteryId:'WALLET_DEPOSIT',normalizedReference:reference,requestId:'dep'}},
  ticketRequests:{}
 };
 const snapshot=(id,row)=>({id,exists:row!==undefined,data:()=>row});
 const db={collection(name){return {
  doc(id){return {get:async()=>snapshot(id,documents[name]?.[id])};},
  where(field,operator,value){
   const select=async limit=>{
    const docs=Object.entries(documents[name]||{}).filter(([,row])=>operator==='in'?value.includes(row[field]):row[field]===value)
     .slice(0,limit).map(([id,row])=>snapshot(id,row));
    return {docs,size:docs.length,empty:!docs.length};
   };
   return {get:()=>select(),limit:limit=>({get:()=>select(limit)})};
  }
 };}};
 const auth={getUser:async id=>({uid:id,email:'fixture@example.test',emailVerified:true})};
 return {documents,db,auth};
}

test('only a named, zero balance 100 ETB historical wallet with intact claims is eligible for review',async()=>{
 const {documents,db,auth}=fixture();
 const original=JSON.stringify(documents);
 const without=await inspectCutover(db,auth,null);
 assert.equal(without.blockers.customerOrPaymentOverlap,1);
 const withReview=await inspectCutover(db,auth,null,review);
 assert.equal(withReview.reviewedHistoricalWallets,1);
 assert.equal(withReview.readyToStage,1);
 assert.deepEqual(withReview.blockers,{needTwoGeneralAdministratorsForRecovery:1});
 assert.equal(JSON.stringify(documents),original);
});

test('nonzero balances, unrelated payment activity, or incomplete reversal evidence remain blockers',async()=>{
 const changes=[
  docs=>{docs.walletAccounts[companyId+'_'+uid].balanceSantim=1;},
  docs=>{docs.walletLedger.reverse.deltaSantim=-9999;},
  docs=>{docs.walletFinancialAudits['reverse-audit'].depositId='different';},
  docs=>{delete docs.walletFinancialAudits['reverse-audit'];},
  docs=>{docs.walletLedger.reverse.evidenceId='wrong-audit';},
  docs=>{delete docs.paymentClaims[makePaymentClaimId(reference)];},
  docs=>{docs.paymentClaims[makePaymentClaimId(reference)].requestId='some-other-payment';},
  docs=>{docs.ticketRequests.test={uid};},
  docs=>{docs.depositRequests.unrelated={uid};}
 ];
 for(const change of changes){
  const {documents,db,auth}=fixture();change(documents);
  const result=await inspectCutover(db,auth,null,review);
  assert.equal(result.reviewedHistoricalWallets,0);
  assert.equal(result.blockers.customerOrPaymentOverlap,1);
  assert.equal(result.blockers.historicalWalletReviewDidNotMatch,1);
 }
});

function deterministicFixture(){
 const env=fixture();
 const id='test_reversal_'+review.depositId;
 const reversal={uid,companyId,depositId:review.depositId,type:'test_balance_reversal',
  amountSantim:-10000,actorId:'reviewed-actor',reason:'Reverse the historical test deposit'};
 delete env.documents.walletLedger.reverse;
 delete env.documents.walletFinancialAudits['reverse-audit'];
 env.documents.walletLedger[id]={...reversal};
 env.documents.walletFinancialAudits[id]={...reversal,operation:'test_balance_reversal'};
 return {...env,id,review:{...review,reversalLedgerId:id,reversalAuditId:id}};
}

test('accepts the actual deterministic reversal pair without evidenceId or ledgerId',async()=>{
 const {documents,db,auth,review}=deterministicFixture();
 const original=JSON.stringify(documents);
 const result=await inspectCutover(db,auth,null,review);
 assert.equal(result.reviewedHistoricalWallets,1);
 assert.deepEqual(result.blockers,{needTwoGeneralAdministratorsForRecovery:1});
 assert.equal(JSON.stringify(documents),original);
});

test('a deterministic ID does not excuse mismatched reversal records or a missing permanent claim',async()=>{
 const changes=[
  (docs,id)=>{docs.walletLedger[id].type='some_other_adjustment';},
  (docs,id)=>{delete docs.walletFinancialAudits[id].type;},
  (docs,id)=>{docs.walletFinancialAudits[id].operation='some_other_adjustment';},
  (docs,id)=>{docs.walletFinancialAudits[id].actorId='different-actor';},
  (docs,id)=>{docs.walletFinancialAudits[id].reason='different reason';},
  (docs,id)=>{docs.walletLedger[id].reason=docs.walletFinancialAudits[id].reason=' ';},
  (docs,id)=>{docs.walletLedger[id].amountSantim=-9999;},
  (docs,id)=>{docs.walletLedger[id].evidenceId='different-audit';},
  (docs,id,review)=>{
   docs.walletFinancialAudits['other-id']=docs.walletFinancialAudits[id];
   delete docs.walletFinancialAudits[id];review.reversalAuditId='other-id';
  },
  docs=>{delete docs.paymentClaims[makePaymentClaimId(reference)];}
 ];
 for(const change of changes){
  const {documents,db,auth,id,review}=deterministicFixture();change(documents,id,review);
  const result=await inspectCutover(db,auth,null,review);
  assert.equal(result.reviewedHistoricalWallets,0);
  assert.equal(result.blockers.customerOrPaymentOverlap,1);
 }
});
