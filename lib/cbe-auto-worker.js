'use strict';

const crypto=require('node:crypto');
const {paymentClaimRef,claimSnapshotStatus,normalizePaymentReference}=require('./payment-claims');
const {cbeAccounts,evaluateAutoPayment}=require('./cbe-auto-eligibility');
const {verifyCheckEtPayment,safeProviderReason}=require('./checket-verify');
const {readFinalReceipt}=require('./checket-private-receipt');
const {cutoverMs,timeMs,isAfterCutover}=require('./cbe-auto-cutover');
const evidenceStore=require('./cbe-verification-evidence');
const {usesAutomaticApproval}=require('./lottery-approval-mode');
const {activationRef,enabledFor,configuredCbe}=require('./cbe-auto-activation');
const LOCAL_VERIFICATION_FAILURES=new Set(['api_key_missing','request_timeout','connection_failed']);

function checkWorkerSecret(req, env=process.env) {
  const expected=String(env.LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET||'');
  const supplied=String(req.headers?.authorization||'').replace(/^Bearer\s+/i,'');
  const expectedBytes=Buffer.from(expected),suppliedBytes=Buffer.from(supplied);
  if(expectedBytes.length<32 || suppliedBytes.length!==expectedBytes.length)return false;
  return crypto.timingSafeEqual(expectedBytes,suppliedBytes);
}
// Firestore Timestamp and native Date must both preserve lease expiry.
function ts(value) { return timeMs(value); }
async function leaseQueueItem(db,entry,now=Date.now()) {
  const qRef=db.collection('autoPaymentQueue').doc(entry.id);
  return db.runTransaction(async tx=>{
    const snap=await tx.get(qRef);
    if(!snap.exists)return false;
    const v=snap.data()||{};
    const state=String(v.state||'');
    const leaseUntil=ts(v.leaseUntil), retryAt=ts(v.nextAttemptAt);
    if(v.attempts>=3 || !['pending','processing'].includes(state) ||
      (state==='processing' && (!Number.isFinite(leaseUntil)||leaseUntil>now)) ||
      (Number.isFinite(retryAt)&&retryAt>now))return false;
    tx.update(qRef,{
      state:'processing',leaseUntil:new Date(now+90000),
      attempts:Number(v.attempts||0)+1,updatedAt:new Date(now)
    });
    return true;
  });
}
async function complete(db,requestId,state,reason='',nextMs=0) {
  const ref=db.collection('autoPaymentQueue').doc(requestId);
  await ref.update({
    state, reasonCode:reason||null,updatedAt:new Date(),
    leaseUntil:null,
    nextAttemptAt:nextMs?new Date(nextMs):null
  });
}
async function inspectRequest(db,requestId, deps={}) {
  const snap=await db.collection('ticketRequests').doc(requestId).get();
  if(!snap.exists)return {decision:'manual_review',reasons:['request_missing']};
  const purchase=snap.data()||{};
  if(purchase.lotteryId==='dan-mart-round-4')return {decision:'disabled',reasons:['dedicated_staff_workflow']};
  const [lotto,activationSnap]=await Promise.all([
    db.collection('lotteries').doc(String(purchase.lotteryId||'')).get(),
    activationRef(db,purchase.lotteryId).get()
  ]);
  if(!lotto.exists)return {decision:'manual_review',reasons:['lottery_missing']};
  let lottery=lotto.data()||{};
  const activation=activationSnap.exists?activationSnap.data():null;
  const round=purchase.lotteryId==='danmart4'?require('./danmart4.cjs'):null;
  if(round)lottery=round.effective(lottery,activation,deps.env||process.env);
  if(purchase.status==='approved')return {decision:'already_approved',reasons:[]};
  if(purchase.status==='rejected' && purchase.automaticRejection?.code)
    return {decision:'already_rejected',reasons:[]};
  // Missing mode is intentionally manual for every pre-feature lottery.
  if(!usesAutomaticApproval(lottery)){
    return {decision:'manual_review',reasons:['lottery_uses_manual_approval']};
  }
  if(!enabledFor(lottery,round?round.verificationConfig(activation):activation,deps.env||process.env)){
    return {decision:'disabled',reasons:['automatic_activation_missing_paused_or_global_off']};
  }
  // Skip old test purchases before paying for another provider verification.
  if(!Number.isFinite(cutoverMs(deps.env||process.env)) ||
     !(timeMs(purchase.createdAt)>=cutoverMs(deps.env||process.env))) {
    return {decision:'manual_review',reasons:['purchase_before_go_live_cutover']};
  }
  const accounts=cbeAccounts(lottery);
  const pinnedAccount=configuredCbe(lottery)?.account;
  if(purchase.status!=='pending'||lottery.status!=='active'||accounts.length!==1||
    !String(accounts[0].holderName||'').trim() ||
    String(accounts[0]?.number||'').replace(/\s/g,'')!==pinnedAccount) {
    return {decision:'manual_review',reasons:['purchase_lottery_or_receiver_not_eligible']};
  }
  const store=deps.evidenceStore||evidenceStore;
  const receivingAccount=String(accounts[0].number||'').replace(/\s/g,'');
  // Resume from server-owned evidence before considering a provider call.
  // An earlier Check.et verification is never spent again on a retry.
  const saved=await store.readSavedEvidence(db,requestId,purchase,receivingAccount);
  if(saved.status!=='usable' && saved.status!=='absent'){
    return {decision:'manual_review',reasons:['verification_cache_'+saved.status]};
  }
  let verification;
  let verifiedAt;
  if(saved.status==='usable'){
    verification=saved.payment;
    verifiedAt=saved.verifiedAt;
  }else{
    let ref=normalizePaymentReference(purchase.reference);
    let receiptFile;
    const readReceipt=deps.readReceipt||readFinalReceipt;
    if(purchase.proofPath){
      let extraction=purchase.receiptExtraction;
      if(!extraction){
        if((deps.env||process.env).LOTTERY_CBE_RECEIPT_OCR_ENABLED!=='true')
          return {decision:'manual_review',reasons:['receipt_ocr_disabled']};
        try {
          receiptFile=await readReceipt(purchase);
        }catch{
          return {decision:'manual_review',reasons:['original_receipt_unavailable']};
        }
        extraction=await require('./cbe-receipt-reference').extractReferenceFromReceipt({
          ...receiptFile,bank:'cbe'});
        if(round){
          const until=Date.now()+12000;
          while(extraction.reason==='ocr_busy_manual_review'&&Date.now()<until){
            await new Promise(resolve=>setTimeout(resolve,150));
            extraction=await require('./cbe-receipt-reference').extractReferenceFromReceipt({...receiptFile,bank:'cbe'});
          }
          if(extraction.reason==='ocr_busy_manual_review')return {decision:'retry',reasons:['ocr_busy']};
        }
        const search=round&&extraction.ok?{dm4Search:round.index({...purchase,reference:extraction.reference})}:{};
        await db.collection('ticketRequests').doc(requestId).update({receiptExtraction:extraction,...search});
      }
      if(!extraction.ok)return {decision:'manual_review',reasons:['receipt_extraction_failed']};
      if(ref && ref!==extraction.reference)return {decision:'manual_review',reasons:['receipt_customer_reference_conflict']};
      ref=extraction.reference;
    }
    if(!/^FT[A-Z0-9]{8,30}$/.test(ref))return {decision:'manual_review',reasons:['no_verifiable_reference_or_receipt']};
    const consumed=await paymentClaimRef(db,ref).get();
    if(consumed.exists)return {decision:'reject',reasons:['payment_claim_already_used'],
      rejection:{code:'duplicate',reason:require('./cbe-auto-rejection').REASONS.duplicate},
      reference:ref,lotteryId:purchase.lotteryId};
    if(purchase.proofPath && !receiptFile){
      try {
        receiptFile=await readReceipt(purchase);
      }catch{
        return {decision:'manual_review',reasons:['original_receipt_unavailable']};
      }
    }
    // Check.et skips reading the file when bank and transactionNumber are supplied.
    const proof=purchase.proofPath?{receiptFile}:{transactionNumber:ref};
    // Durable marker precedes the only external request. OCR failure never calls Check.et.
    try{
      await store.markProviderAttempt(db,requestId,purchase,receivingAccount,Date.now(),ref,purchase.proofPath?'receipt':'reference');
    }catch(error){
      return {decision:'manual_review',reasons:['verification_attempt_cannot_be_safely_started']};
    }
    const queueRef=db.collection('autoPaymentQueue').doc(requestId);
    try {
      const input={bank:'cbe',accountNumber:receivingAccount,
        expectedAmount:Number(purchase.total),...proof};
      verification=await (deps.verify||verifyCheckEtPayment)(input);
    }catch(err){
      // Do not blindly retry. Check.et may already have recorded verification,
      // and returning 409/503 does not prove it did not process the payment.
      const status=err?.providerHttpStatus;
      const failure=err?.verificationFailure;
      const diagnostic=Number.isInteger(status)&&status>=100&&status<=599
        ? {providerHttpStatus:status,providerCode:err?.providerCode||'unknown',
          providerValidationFields:Array.isArray(err?.providerValidationFields)?err.providerValidationFields:[],
          providerErrorReasons:Array.isArray(err?.providerErrorReasons)?err.providerErrorReasons.map(safeProviderReason).filter(Boolean).slice(0,12):[],
          failureReason:status<400?'unexpected_response':'provider_http_error'}
        : {failureReason:LOCAL_VERIFICATION_FAILURES.has(failure)?failure:'verification_failed'};
      console.warn('Automatic CBE verification failed',{requestId,...diagnostic});
      await queueRef.update({firstCheckEtResult:diagnostic,firstCheckEtState:'uncertain'});
      return {decision:'manual_review',reasons:['provider_result_uncertain_check_dashboard']};
    }
    try{
      await queueRef.update({firstCheckEtResult:evidenceStore.reviewResult(verification),firstCheckEtState:'returned'});
    }catch{
      console.warn('Could not store automatic CBE verification result',{requestId});
      return {decision:'manual_review',reasons:['could_not_store_provider_response']};
    }
    // An explicit account mismatch from the original file is a negative result,
    // not a successful bank lookup. Check.et may return a different receipt ID
    // (V2), no bank date and exists=false. Only this receipt-based rejection
    // bypasses the positive verification guards; all other paths stay unchanged.
    if(proof.receiptFile && verification.bank==='cbe' &&
      verification.inputMethod===(receiptFile.mime==='application/pdf'?'pdf':'image') &&
      verification.strictReceiverMatchRequested===true &&
      verification.providerHttpStatus===422 && verification.providerCode==='account_mismatch' &&
      verification.providerSuccess===false && verification.verified===false &&
      verification.providerDuplicate!==true && verification.providerReceiverCheck!=='match' &&
      verification.receiverAccountStatus!=='exact_match'){
      return {decision:'reject',reasons:['account_mismatch'],
        rejection:{code:'account_mismatch',reason:require('./cbe-auto-rejection').REASONS.account_mismatch,
          receiptMismatchFingerprint:evidenceStore.paymentFingerprint(requestId,purchase,receivingAccount)},
        verification,reference:ref,lotteryId:purchase.lotteryId};
    }
    if(normalizePaymentReference(verification.reportedTransactionNumber)!==ref)return {decision:'manual_review',reasons:['provider_reference_conflict']};
  }
  if(round){
    const time=round.bankTime(verification,activation);
    const rejected=code=>({decision:'reject',reasons:[code],rejection:{code},reference:normalizePaymentReference(verification.reportedTransactionNumber),lotteryId:purchase.lotteryId});
    if(['mismatch','masked_suffix_mismatch'].includes(verification.receiverAccountStatus)||verification.providerReceiverCheck==='mismatch')return rejected('account_mismatch');
    if(time==='before_creation')return rejected(time);
    if(time!=='eligible')return {decision:'manual_review',reasons:[time]};
    if(verification.providerDuplicate===true)return rejected('duplicate');
    if(verification.amount!==purchase.total)return {decision:'manual_review',reasons:['amount_review']};
  }
  // Historical purchases and transfers were deliberately used for test runs.
  // A fresh launch only permits BOTH the purchase and the bank transfer
  // to occur on/after the explicitly configured cutover timestamp.
  if(!isAfterCutover(purchase.createdAt,verification.transactionDate,deps.env||process.env)){
    return {decision:'manual_review',reasons:['purchase_or_bank_transfer_before_go_live_cutover']};
  }
  const reference=normalizePaymentReference(verification.reportedTransactionNumber);
  if(!/^FT[A-Z0-9]{8,30}$/.test(reference))return {decision:'manual_review',reasons:['no_verified_reference']};
  const rejection=require('./cbe-auto-rejection').providerRejection({
    verification,reference,requiredAmount:purchase.total
  });
  if(rejection)return {decision:'reject',reasons:[rejection.code],rejection,verification,
    reference,lotteryId:purchase.lotteryId};
  const ledger=paymentClaimRef(db,reference);
  const [claimSnap,exactMatches]=await Promise.all([
    ledger.get(),db.collection('ticketRequests').where('reference','==',reference).limit(21).get()
  ]);
  const other=exactMatches.docs.filter(d=>d.id!==requestId);
  const duplicate={
    claimStatus:claimSnapshotStatus(claimSnap,requestId),
    otherCount:other.length,otherApprovedCount:other.filter(d=>d.data().status==='approved').length,
    truncated:exactMatches.size===21
  };
  const assessment=evaluateAutoPayment({purchase,lottery,verification,duplicate});
  if(!assessment.eligible)return {
    decision:'manual_review',reasons:assessment.reasons,verification,
    reference,lotteryId:purchase.lotteryId
  };
  let savedFingerprint=saved.fingerprint;
  if(saved.status==='absent'){
    try{
      const written=await store.saveVerifiedEvidence(
        db,requestId,purchase,receivingAccount,verification);
      verifiedAt=written.verifiedAt;
      savedFingerprint=written.fingerprint;
    }catch(err){
      // A provider response without a durable record is not safe to consume.
      // Do not call Check.et again; send to a human for reconciliation.
      return {decision:'manual_review',reasons:['could_not_persist_verified_payment']};
    }
  }
  return {
    decision:'eligible',reasons:[],verification,reference,lotteryId:purchase.lotteryId,
    immutableGuard:{
      requestId,lotteryId:purchase.lotteryId,reference,
      account:String(accounts[0].number||'').replace(/\s/g,''),
      expectedAmount:Number(purchase.total),
      transactionDate:verification.transactionDate,
      verifiedAt,
      fingerprint:savedFingerprint,
      policy:assessment.policy,
      cutoffMs:cutoverMs(deps.env||process.env),
      bankMethod:'strict_receiver_match',
      receiveName:String(verification.receiverName||'')
    }
  };
}
async function processOne(db,requestId,{approve,reject,env=process.env,verify,readReceipt}={}){
  const result=await inspectRequest(db,requestId,{env,verify,readReceipt});
  if(result.lotteryId==='danmart4'&&['reject','eligible'].includes(result.decision)){
    try{return await require('./danmart4.cjs').finish(db,requestId,result,null,env)}
    catch(e){
      const row=(await db.collection('ticketRequests').doc(requestId).get()).data();
      if(['approved','rejected'].includes(row?.status))return row.status;
      if(row?.verifiedPayment)return 'awaiting_number';
      await complete(db,requestId,'manual_review',e.safeCode||'approval_needs_review');return 'manual_review';
    }
  }
  if(result.decision==='already_approved'){
    await complete(db,requestId,'approved','approved_before_queue_recovery');
    return 'approved';
  }
  if(result.decision==='already_rejected'){
    await complete(db,requestId,'rejected','rejected_before_queue_recovery');
    return 'rejected';
  }
  if(result.decision==='disabled') {
    await complete(db,requestId,'manual_review','disabled');return 'manual_review';
  }
  if(result.decision==='retry') {
    const snap=await db.collection('autoPaymentQueue').doc(requestId).get();
    const attempts=Number(snap.data()?.attempts||1);
    if(attempts>=3){await complete(db,requestId,'manual_review','verification_failed_after_retries');return 'manual_review';}
    await complete(db,requestId,'pending','retry_provider',Date.now()+Math.min(900000,60000*2**(attempts-1)));
    return 'retry';
  }
  if(result.decision==='reject'){
    if(typeof reject!=='function'){
      await complete(db,requestId,'manual_review','rejection_callback_not_configured');
      return 'manual_review';
    }
    try{
      await reject(requestId,result.lotteryId,result.reference,result.rejection);
      return 'rejected';
    }catch(err){
      if(/already been reviewed/i.test(String(err.message))){
        await complete(db,requestId,'manual_review','already_handled');return 'manual_review';
      }
      await complete(db,requestId,'manual_review','automatic_rejection_uncertain_reconcile');
      return 'manual_review';
    }
  }
  if(result.decision!=='eligible') {
    await complete(db,requestId,'manual_review',(result.reasons||[]).slice(0,4).join(','));
    return 'manual_review';
  }
  try {
    if(typeof approve!=='function')throw new Error('approval_callback_not_configured');
    await approve(requestId,result.lotteryId,result.reference,result.immutableGuard);
    await complete(db,requestId,'approved','official_cbe');
    return 'approved';
  }catch(err){
    if(/already been reviewed/i.test(String(err.message)) ||
       /PAYMENT_REFERENCE_CLAIMED/.test(String(err.code))){
      await complete(db,requestId,'manual_review','already_handled_or_claimed');return 'manual_review';
    }
    // Approval may have committed while the response was lost. On next run
    // inspectRequest first checks purchase.status; if still pending it reuses
    // the SAVED provider evidence and retries the atomic Firestore issuance.
    // Do not call Check.et a second time.
    const snap=await db.collection('autoPaymentQueue').doc(requestId).get();
    if(Number(snap.data()?.attempts||0)<3){
      await complete(db,requestId,'pending','approval_uncertain_reuse_saved_evidence',Date.now()+30000);
      return 'retry';
    }
    await complete(db,requestId,'manual_review','approval_uncertain_reconcile');
    return 'manual_review';
  }
}
async function runBatch(db,{approve,reject,env=process.env,verify,readReceipt}={}){
  if(env.VERCEL_ENV!=='production' || env.LOTTERY_CBE_AUTO_APPROVAL_ENABLED!=='true' ||
    !Number.isFinite(cutoverMs(env)) || Date.now()<cutoverMs(env)) {
    return {disabled:true,processed:0};
  }
  const [pending,processing]=await Promise.all([
    db.collection('autoPaymentQueue').where('state','==','pending').limit(12).get(),
    db.collection('autoPaymentQueue').where('state','==','processing').limit(6).get()
  ]);
  const report={processed:0,approved:0,rejected:0,manual_review:0,retry:0};
  // Resume expired leases; processOne is idempotent and approved requests cannot
  // get new tickets twice because of the request status and atomic claim ledger.
  const queued=[...processing.docs,...pending.docs];
  for(const doc of queued.slice(0,6)){
    if(report.processed>=3)break;
    if(!await leaseQueueItem(db,doc))continue;
    report.processed++;
    const result=await processOne(db,doc.id,{approve,reject,env,verify,readReceipt});
    report[result]=(report[result]||0)+1;
  }
  return report;
}
// Used by a Firestore create event. Process ONLY this request; never scan
// or take another buyer's queued payment during an event dispatch.
async function runQueueItem(db,requestId,{approve,reject,env=process.env,verify,readReceipt}={}){
  const report={processed:0,approved:0,rejected:0,manual_review:0,retry:0};
  if(!/^[a-f0-9]{40}$/.test(String(requestId||'')))return report;
  if(env.VERCEL_ENV!=='production' || env.LOTTERY_CBE_AUTO_APPROVAL_ENABLED!=='true' ||
     !Number.isFinite(cutoverMs(env)) || Date.now()<cutoverMs(env)){
    return {...report,disabled:true};
  }
  const queue=await db.collection('autoPaymentQueue').doc(requestId).get();
  if(!queue.exists || !await leaseQueueItem(db,{id:requestId}))return report;
  report.processed=1;
  const state=await processOne(db,requestId,{approve,reject,env,verify,readReceipt});
  if(Object.prototype.hasOwnProperty.call(report,state))report[state]++;
  return report;
}
module.exports={enabledFor,checkWorkerSecret,leaseQueueItem,inspectRequest,processOne,runBatch,runQueueItem};
