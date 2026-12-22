const {reviewInput,checkRevision,reviewAction}=require('../../lib/admin-payment-review');
const crypto = require('crypto');
const { adminDb, FieldValue } = require('../telegram/_lib');
const { getAuth } = require('firebase-admin/auth');
const { getStorage } = require('firebase-admin/storage');
const { adminTenantId, verifyAdminIdentity, requireAdminIsolation } = require('../../lib/admin-auth');
const { paymentClaimRef, normalizePaymentReference, claimSnapshotStatus, assertClaimFree, createPaymentClaim } = require('../../lib/payment-claims');

function readBearer(req) {
  const h = String(req.headers?.authorization || '');
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try {
    return JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body));
  } catch {
    throw new Error('Invalid request body.');
  }
}

function normalizePhone(phone) {
  return String(phone || '').replace(/[^0-9+]/g, '').replace(/^\+251/, '0').trim();
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

async function authenticateAdmin(req, db) {
  const token = readBearer(req);
  if (!token) throw Object.assign(new Error('Missing Firebase ID token.'), { statusCode: 401 });

  const {caller} = await verifyAdminIdentity(db,getAuth(),token);
  const callerSnap = await db.collection('users').doc(caller.uid).get();

  if (!callerSnap.exists) {
    throw Object.assign(new Error('Admin profile not found.'), { statusCode: 403 });
  }

  const profile = callerSnap.data() || {};
  if (profile.role !== 'generalAdmin' && profile.role !== 'lotteryAdmin') {
    throw Object.assign(new Error('Not authorized.'), { statusCode: 403 });
  }

  return { caller, profile };
}

function assertLotteryAccess(profile, lotteryId) {
  if (lotteryId === 'dan-mart-round-4'||lotteryId==='danmart4') throw Object.assign(new Error('Use the dedicated staff workflow.'),{statusCode:403});
  if (profile.role !== 'lotteryAdmin') return;
  const ids = Array.isArray(profile.lotteryIds) ? profile.lotteryIds : [];
  if (!ids.includes(lotteryId)) {
    throw Object.assign(new Error('You are not assigned to this lottery.'),{statusCode:403});
  }
}

// Narrow server-side award update: do not depend on unrelated legacy
// lottery fields passing the browser's full-document schema validator.
async function saveLotteryAwards(db,uid,lotteryId,awards){
  const fail=(message,statusCode)=>Object.assign(new Error(message),{statusCode});
  if(typeof lotteryId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(lotteryId))
    throw fail('Select a valid lottery.',400);
  if(!Array.isArray(awards)||awards.length<1||awards.length>10||
    awards.some(a=>typeof a!=='string'||!a.trim()||a.trim().length>200))
    throw fail('Enter 1 to 10 awards, each with 1 to 200 characters.',400);
  const values=awards.map(a=>a.trim());
  await db.runTransaction(async tx=>{
    const lotteryRef=db.collection('lotteries').doc(lotteryId);
    const [userSnap,lotterySnap]=await Promise.all([
      tx.get(db.collection('users').doc(uid)),tx.get(lotteryRef)
    ]);
    const profile=userSnap.data()||{};
    if(!userSnap.exists||!['generalAdmin','lotteryAdmin'].includes(profile.role))
      throw fail('Not authorized.',403);
    assertLotteryAccess(profile,lotteryId);
    if(!lotterySnap.exists)throw fail('Lottery not found.',404);
    if(lotterySnap.data()?.cleanupInProgress===true)
      throw fail('Lottery cleanup is in progress.',409);
    const now=FieldValue.serverTimestamp();
    tx.update(lotteryRef,{awards:values,awardsUpdatedAt:now,awardsUpdatedBy:uid});
    tx.create(db.collection('auditLogs').doc(),{
      action:'updateLotteryAwards',lotteryId,adminId:uid,awards:values,createdAt:now
    });
  });
  return values;
}

async function approveRequest(db, caller, profile, requestId, requestedLotteryId, manualReference = '', autoGuard = null, review = null) {
  let result = null;

  await db.runTransaction(async tx => {
    const requestRef = db.collection('ticketRequests').doc(requestId);
    const requestSnap = await tx.get(requestRef);

    if (!requestSnap.exists) throw new Error('Request not found.');

    const request = requestSnap.data() || {};
    const lotteryId = String(request.lotteryId || requestedLotteryId || '').trim();

    if (!lotteryId) throw new Error('This request has no lottery ID.');
    if (requestedLotteryId && requestedLotteryId !== lotteryId) {
      throw new Error('Request does not belong to the selected lottery.');
    }
    if (request.status !== 'pending') {
      throw new Error('This request has already been reviewed.');
    }

    // For screenshot/PDF-only requests the admin must transcribe the verified
    // bank transaction reference before approving. Without a reference it is
    // impossible to guarantee that the same payment cannot be spent again.
    if(review){
      checkRevision(request,review.revision);
      if(Number(request.reviewCallUntil)>Date.now())throw Object.assign(new Error('Verification is running.'),{statusCode:409});
    }
    const reference = review ? review.reference : String(request.reference || manualReference || '').trim();
    const normalized = normalizePaymentReference(reference);
    if (!/^[A-Z0-9_-]{5,80}$/.test(normalized)) {
      throw Object.assign(new Error('Approval requires a bank transaction reference. For receipt-only purchases, enter the reference printed on the receipt.'),{statusCode:400});
    }
    if (!review && !autoGuard && request.reference && manualReference &&
      normalizePaymentReference(request.reference) !== normalizePaymentReference(manualReference)) {
      throw Object.assign(new Error('Cannot replace the original payment reference.'),{statusCode:400});
    }
    const lotteryRef = db.collection('lotteries').doc(lotteryId);
    const claimRef = paymentClaimRef(db, reference);
    const queueRef=autoGuard ? db.collection('autoPaymentQueue').doc(requestId) : null;
    // Read order, lottery, claim, and durably verified bank evidence before
    // any writes. The receipt snapshot must belong to this precise purchase.
    const [lotterySnap, claimSnap, queueSnap, activationSnap] = await Promise.all([
      tx.get(lotteryRef), claimRef ? tx.get(claimRef) : Promise.resolve(null),
      queueRef ? tx.get(queueRef) : Promise.resolve(null),
      autoGuard ? tx.get(require('../../lib/cbe-auto-activation').activationRef(db,lotteryId)) : Promise.resolve(null)
    ]);
    if (!lotterySnap.exists) throw new Error('Lottery not found.');

    const lottery = lotterySnap.data() || {};
    if (lottery.cleanupInProgress === true) throw new Error('Lottery cleanup is in progress. Approvals are disabled.');
    assertLotteryAccess(profile, lotteryId);
    if (claimRef) assertClaimFree(claimSnapshotStatus(claimSnap, requestId));
    if(autoGuard){
      const {isAfterCutover,cutoverMs}=require('../../lib/cbe-auto-cutover');
      const {enabledFor}=require('../../lib/cbe-auto-activation');
      const {usesAutomaticApproval}=require('../../lib/lottery-approval-mode');
      const {nameKey,cbeAccounts,timestampMs}=require('../../lib/cbe-auto-eligibility');
      const [configured]=cbeAccounts(lottery);
      const {checkSavedEvidence,MAX_AGE_MS}=require('../../lib/cbe-verification-evidence');
      const bankEvidence=queueSnap?.exists && configured
        ? checkSavedEvidence(queueSnap.data()?.verifiedEvidence,
            requestId,request,String(configured.number).replace(/\s/g,''))
        : {status:'missing_queue'};
      const stored=bankEvidence.payment||{};
      const guardTime=Number(autoGuard.verifiedAt||0);
      const createdAt=timestampMs(request.createdAt);
      const paidAt=timestampMs(autoGuard.transactionDate);
      const valid = usesAutomaticApproval(lottery) &&
        enabledFor(lottery,activationSnap?.exists?activationSnap.data():null) && lottery.status==='active' &&
        String(autoGuard.requestId)===requestId &&
        String(autoGuard.lotteryId)===lotteryId &&
        autoGuard.policy==='CBE_UNATTENDED_V2' &&
        autoGuard.bankMethod==='strict_receiver_match' &&
        Number(autoGuard.cutoffMs)===cutoverMs() &&
        isAfterCutover(request.createdAt,autoGuard.transactionDate) &&
        normalizePaymentReference(autoGuard.reference)===normalized &&
        (!request.reference || normalizePaymentReference(request.reference)===normalized) &&
        Number(autoGuard.expectedAmount)===Number(request.total) &&
        bankEvidence.status==='usable' && queueSnap?.data()?.state==='processing' &&
        bankEvidence.fingerprint===autoGuard.fingerprint &&
        bankEvidence.verifiedAt===guardTime &&
        stored.verified===true && stored.providerDuplicate===false &&
        stored.providerCbeAccountCheck===true &&
        stored.strictReceiverMatchRequested===true &&
        stored.providerCheckStatus==='pass' &&
        stored.providerReceiverCheck==='match' &&
        stored.providerAmountCheck==='match' &&
        stored.bank==='cbe' && stored.reportedBank==='cbe' &&
        ['official','mobile_api'].includes(stored.verificationMethod) && stored.status==='completed' &&
        normalizePaymentReference(stored.reportedTransactionNumber)===normalized &&
        stored.transactionDate===autoGuard.transactionDate &&
        stored.receiverName===autoGuard.receiveName &&
        stored.currency==='ETB' && Number(stored.amount)===Number(request.total) &&
        ['exact_match','masked_unverifiable'].includes(stored.receiverAccountStatus) &&
        (stored.receiverAccountStatus!=='masked_unverifiable' ||
          (/^\d{4,8}$/.test(String(stored.maskedReceiverSuffix||'')) &&
            String(autoGuard.account).endsWith(String(stored.maskedReceiverSuffix))) ||
          (!/^\d{4,8}$/.test(String(stored.maskedReceiverSuffix||'')) &&
            stored.strictReceiverMatchRequested===true &&
            stored.providerReceiverCheck==='match')) &&
        configured && cbeAccounts(lottery).length===1 &&
        String(configured.number).replace(/\s/g,'')===String(autoGuard.account) &&
        activationSnap?.data()?.account===String(autoGuard.account) &&
        nameKey(configured.holderName)===nameKey(autoGuard.receiveName) &&
        Number.isFinite(createdAt) && Number.isFinite(paidAt) &&
        paidAt<=Date.now()+5*60000 &&
        Date.now()-guardTime>=0 && Date.now()-guardTime<MAX_AGE_MS;
      if(!valid)throw Object.assign(new Error('CBE auto approval guard did not pass; send to manual review.'),{statusCode:409});
    }

    const min = Number(lottery.min);
    const max = Number(lottery.max);
    const quantity = Number(request.quantity);

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new Error('Invalid ticket quantity.');
    }

    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
      throw new Error('Lottery ticket range is not configured correctly.');
    }

    const currentRaw = Number(lottery.nextTicketNumber);
    const next = Number.isFinite(currentRaw) ? Math.max(min, currentRaw) : min;
    const last = next + quantity - 1;

    if (next > max || last > max) {
      throw new Error('There are not enough remaining ticket numbers in this lottery.');
    }

    const ticketNumbers = Array.from({ length: quantity }, (_, index) => next + index);
    const phone = normalizePhone(request.phone);
    const phoneHash = String(request.phoneHash || '') || sha256(phone);
    const now = FieldValue.serverTimestamp();

    // Atomic with ticket assignment: two concurrent purchases cannot spend the
    // same normalized reference, including references extracted from proof uploads.
    const hasPaymentClaim = createPaymentClaim(tx, claimRef, {
      requestId, lotteryId, createdBy:caller.uid, at:now,reference:normalized,bankCategory:review?.bank || (autoGuard ? 'cbe' : 'other')
    });

    // The lottery counter is the sole allocator for new approvals.
    // tx.create prevents an unexpected stale-counter collision from overwriting a ticket.
    for (const number of ticketNumbers) {
      const ticketRef = db.collection('tickets').doc(`${lotteryId}_${number}`);
      tx.create(ticketRef, {
        lotteryId,
        number,
        requestId,
        assignedAt: now,
        assignedBy: caller.uid
      });
    }

    tx.update(requestRef, {
      status: 'approved',
      ticketNumbers,
      reviewedBy: caller.uid,
      reviewedAt: now,
      lotteryName: String(lottery.name || lotteryId),
      phoneHash,
      originalCustomerReference:request.originalCustomerReference ?? request.reference ?? '',
      ...(review ? {paymentCorrection:{bank:review.bank,reference:normalized},paymentConfirmedBy:caller.uid} : {}),
      reference,
      paymentClaimProtection: 'consumed_reference'
    });

    tx.update(lotteryRef, {
      nextTicketNumber: last + 1
    });
    // The decision and the retryable notification are committed atomically.
    tx.create(db.collection('buyerNotificationQueue').doc(requestId + '_approved'), {
      requestId, lotteryId, decision: 'approved', state: 'pending',
      attempts: 0, nextAttemptAt: now, createdAt: now
    });

    const publicRef = db
      .collection('publicStatus')
      .doc(phoneHash)
      .collection('requests')
      .doc(requestId);

    tx.set(publicRef, {
      lotteryId,
      lotteryName: String(lottery.name || lotteryId),
      phoneLast4: phone.slice(-4),
      quantity,
      total: Number(request.total || Number(request.price || lottery.price || 0) * quantity),
      status: 'approved',
      ticketNumbers,
      reviewedAt: now
    }, { merge: true });

    tx.set(db.collection('auditLogs').doc(), {
      action: autoGuard ? 'approveRequestAutoCBE' : 'approveRequest',
      verificationPolicy: autoGuard ? autoGuard.policy : null,
      lotteryId,
      requestId,
      adminId: caller.uid,
      ticketNumbers,
      quantity,
      paymentClaimProtection: 'consumed_reference',
      createdAt: now
    });

    result = {
      lotteryId,
      lotteryName: String(lottery.name || lotteryId),
      name: String(request.name || ''),
      phone: String(request.phone || ''),
      reference,
      quantity,
      total: Number(request.total || 0),
      phoneHash,
      paymentClaimProtection: hasPaymentClaim ? 'consumed_reference' : 'reference_missing_manual_only',
      ticketNumbers
    };
  });

  return result;
}

async function cancelApproval(db, caller, profile, requestId, reason) {
  let notification = null;

  await db.runTransaction(async tx => {
    const requestRef = db.collection('ticketRequests').doc(requestId);
    const requestSnap = await tx.get(requestRef);

    if (!requestSnap.exists) throw new Error('Request not found.');

    const request = requestSnap.data() || {};
    if (request.status !== 'approved') {
      throw new Error('Only approved requests can be cancelled.');
    }
    if (request.paymentMethod === 'wallet') {
      throw Object.assign(
        new Error('Wallet purchases must be refunded by the General Manager.'),
        { statusCode: 403 }
      );
    }

    const lotteryId = String(request.lotteryId || '');
    if (!lotteryId) throw new Error('This request has no lottery ID.');

    const lotteryRef = db.collection('lotteries').doc(lotteryId);
    const lotterySnap = await tx.get(lotteryRef);

    if (!lotterySnap.exists) throw new Error('Lottery not found.');

    const lottery = lotterySnap.data() || {};
    if (lottery.cleanupInProgress === true) throw new Error('Lottery cleanup is in progress. Approvals are disabled.');
    assertLotteryAccess(profile, lotteryId);

    if (lottery.status === 'drawn') {
      throw new Error('This lottery has already been drawn. Approved tickets cannot be cancelled now.');
    }

    const numbers = Array.isArray(request.ticketNumbers) ? request.ticketNumbers : [];
    const phoneHash = String(request.phoneHash || '');
    const now = FieldValue.serverTimestamp();

    // Deletes are safe without reads: ticket document IDs are deterministic,
    // and cancellation never moves the lottery counter backwards or reuses numbers.
    for (const number of numbers) {
      tx.delete(
        db.collection('tickets').doc(`${lotteryId}_${number}`)
      );
    }

    tx.create(db.collection('buyerNotificationQueue').doc(requestId + '_cancelled'), {
      requestId, lotteryId, decision: 'cancelled', state: 'pending',
      attempts: 0, nextAttemptAt: now, createdAt: now
    });
    tx.update(requestRef, {
      status: 'cancelled',
      cancelledAt: now,
      cancelledBy: caller.uid,
      cancellationReason: reason,
      cancelledTicketNumbers: numbers
    });

    if (phoneHash) {
      const publicRef = db
        .collection('publicStatus')
        .doc(phoneHash)
        .collection('requests')
        .doc(requestId);

      tx.set(publicRef, {
        status: 'cancelled',
        cancellationReason: reason,
        cancelledAt: now,
        cancelledTicketNumbers: numbers
      }, { merge: true });
    }

    tx.set(db.collection('auditLogs').doc(), {
      action: 'cancelApproval',
      lotteryId,
      requestId,
      adminId: caller.uid,
      cancellationReason: reason,
      cancelledTicketNumbers: numbers,
      createdAt: now
    });

    notification = {
      chatId: String(request.telegramChatId || ''),
      lottery: String(request.lotteryName || lottery.name || lotteryId),
      numbers
    };
  });


}


async function rejectRequest(db, caller, profile, requestId, requestedLotteryId, reason, review=null) {
  await db.runTransaction(async tx => {
    const ref = db.collection('ticketRequests').doc(requestId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error('Request not found.');
    const request = snap.data() || {};
    const lotteryId = String(request.lotteryId || '');
    if (requestedLotteryId && requestedLotteryId !== lotteryId) {
      throw new Error('Request does not belong to the selected lottery.');
    }
    assertLotteryAccess(profile, lotteryId);
    const selectedLottery = await tx.get(db.collection('lotteries').doc(lotteryId));
    if (!selectedLottery.exists || selectedLottery.data().cleanupInProgress === true) {
      throw new Error('Lottery cleanup is in progress. Payment decisions are disabled.');
    }
    if (request.status !== 'pending') throw new Error('This request has already been reviewed.');
    if(review)checkRevision(request,review.revision);
    const now = FieldValue.serverTimestamp();
    tx.update(ref, {
      ...(review ? {paymentCorrection:{bank:review.bank,reference:review.reference}} : {}),
      status: 'rejected', rejectionReason: reason,
      reviewedBy: caller.uid, reviewedAt: now
    });
    const phone = normalizePhone(request.phone);
    const phoneHash = String(request.phoneHash || sha256(phone));
    tx.set(db.collection('publicStatus').doc(phoneHash).collection('requests').doc(requestId), {
      lotteryId, status: 'rejected', rejectionReason: reason, reviewedAt: now
    }, { merge: true });
    tx.create(db.collection('buyerNotificationQueue').doc(requestId + '_rejected'), {
      requestId, lotteryId, decision: 'rejected', state: 'pending',
      attempts: 0, nextAttemptAt: now, createdAt: now
    });
    tx.create(db.collection('auditLogs').doc(), {
      action: 'rejectRequest', lotteryId, requestId, adminId: caller.uid,
      rejectionReason: reason, createdAt: now
    });
  });
}

async function rejectRequestAutoCbe(db,requestId,requestedLotteryId,reference,rejection){
  await db.runTransaction(async tx=>{
    const requestRef=db.collection('ticketRequests').doc(requestId);
    const requestSnap=await tx.get(requestRef);
    if(!requestSnap.exists)throw new Error('Request not found.');
    const request=requestSnap.data()||{};
    const lotteryId=String(request.lotteryId||'');
    if(lotteryId!==requestedLotteryId)throw new Error('Request does not belong to the selected lottery.');
    if(lotteryId==='dan-mart-round-4'||lotteryId==='danmart4')throw new Error('Dedicated staff workflow required.');
    if(request.status==='rejected' && request.automaticRejection?.code===rejection.code)return;
    if(request.status!=='pending')throw new Error('This request has already been reviewed.');
    const lotterySnap=await tx.get(db.collection('lotteries').doc(lotteryId));
    if(!lotterySnap.exists||lotterySnap.data()?.cleanupInProgress===true)
      throw new Error('Lottery cleanup is in progress. Payment decisions are disabled.');
    // Revalidate the exact private receipt and receiver binding before applying
    // the special file-based account_mismatch decision. Never use client data.
    if(rejection.receiptMismatchFingerprint){
      const {activationRef,configuredCbe,enabledFor}=require('../../lib/cbe-auto-activation');
      const {paymentFingerprint}=require('../../lib/cbe-verification-evidence');
      const lottery=lotterySnap.data()||{};
      const [activationSnap,queueSnap]=await Promise.all([
        tx.get(activationRef(db,lotteryId)),
        tx.get(db.collection('autoPaymentQueue').doc(requestId))
      ]);
      const q=queueSnap.data()||{},v=q.firstCheckEtResult||{};
      const account=configuredCbe(lottery)?.account;
      if(!account||!enabledFor(lottery,activationSnap.data())||!request.proofPath||
        !queueSnap.exists||q.state!=='processing'||q.firstCheckEtInputMethod!=='receipt'||
        q.firstCheckEtState!=='returned'||q.firstSubmittedReference!==reference||
        q.verificationAttemptFingerprint!==rejection.receiptMismatchFingerprint||
        paymentFingerprint(requestId,request,account)!==rejection.receiptMismatchFingerprint||
        v.bank!=='cbe'||!['pdf','image'].includes(v.inputMethod)||
        v.strictReceiverMatchRequested!==true||v.providerHttpStatus!==422||
        v.providerCode!=='account_mismatch'||v.providerSuccess!==false||v.verified!==false||
        v.providerDuplicate===true||v.providerReceiverCheck==='match'||v.receiverAccountStatus==='exact_match'){
        throw new Error('Receipt mismatch evidence changed; manual reconciliation required.');
      }
    }
    const now=FieldValue.serverTimestamp();
    const phone=normalizePhone(request.phone),phoneHash=String(request.phoneHash||sha256(phone));
    const detail={code:rejection.code,reference:normalizePaymentReference(reference),actor:'system:checket-cbe'};
    tx.update(requestRef,{status:'rejected',rejectionReason:rejection.reason,
      automaticRejection:detail,reviewedBy:'system:checket-cbe',reviewedAt:now});
    tx.set(db.collection('publicStatus').doc(phoneHash).collection('requests').doc(requestId),{
      lotteryId,status:'rejected',rejectionReason:rejection.reason,reviewedAt:now
    },{merge:true});
    tx.set(db.collection('buyerNotificationQueue').doc(requestId+'_rejected'),{
      requestId,lotteryId,decision:'rejected',state:'pending',attempts:0,nextAttemptAt:now,createdAt:now
    },{merge:true});
    tx.set(db.collection('autoPaymentQueue').doc(requestId),{
      state:'rejected',reasonCode:rejection.code,leaseUntil:null,nextAttemptAt:null,updatedAt:now
    },{merge:true});
    tx.set(db.collection('auditLogs').doc('auto_cbe_reject_'+requestId),{
      action:'rejectRequestAutoCBE',lotteryId,requestId,adminId:'system:checket-cbe',
      rejectionCode:rejection.code,rejectionReason:rejection.reason,reference:detail.reference,createdAt:now
    },{merge:true});
  });
}

async function reconcileAutomaticRejection(db,caller,profile,requestId,requestedLotteryId,reason){
  await db.runTransaction(async tx=>{
    const ref=db.collection('ticketRequests').doc(requestId),snap=await tx.get(ref);
    if(!snap.exists)throw new Error('Request not found.');
    const request=snap.data()||{},lotteryId=String(request.lotteryId||'');
    if(requestedLotteryId!==lotteryId)throw new Error('Request does not belong to the selected lottery.');
    assertLotteryAccess(profile,lotteryId);
    if(request.status!=='rejected'||!request.automaticRejection?.code)
      throw new Error('Only an automatically rejected request can be reconciled.');
    const now=FieldValue.serverTimestamp(),phone=normalizePhone(request.phone);
    const phoneHash=String(request.phoneHash||sha256(phone));
    tx.update(ref,{status:'pending',rejectionReason:FieldValue.delete(),
      reconciliation:{reason,adminId:caller.uid,at:now},reviewedBy:FieldValue.delete(),reviewedAt:FieldValue.delete()});
    tx.set(db.collection('publicStatus').doc(phoneHash).collection('requests').doc(requestId),{
      status:'pending',rejectionReason:FieldValue.delete(),reconciledAt:now
    },{merge:true});
    tx.set(db.collection('autoPaymentQueue').doc(requestId),{
      state:'manual_review',reasonCode:'administrator_reconciliation',leaseUntil:null,nextAttemptAt:null,updatedAt:now
    },{merge:true});
    tx.update(db.collection('buyerNotificationQueue').doc(requestId+'_rejected'),{
      state:'cancelled',cancelReason:'administrator_reconciliation',updatedAt:now
    });
    tx.set(db.collection('auditLogs').doc(),{action:'reconcileAutomaticRejection',lotteryId,requestId,
      adminId:caller.uid,reconciliationReason:reason,originalRejectionCode:request.automaticRejection.code,createdAt:now});
  });
}

// Admin-authenticated, short-lived read link. Private bucket rules stay deny-all;
// only a verified admin assigned to this lottery may obtain the signed URL.
// Actual receipt bytes travel Storage -> browser, not Storage -> Vercel -> browser.
async function servePaymentReceipt(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const depositId=String(req.query?.depositId||'').trim();
    const requestId = String(req.query?.requestId || '').trim();
    if(depositId){
      if(!/^[a-f0-9]{40}$/.test(depositId))return res.status(400).json({ok:false,error:'Invalid deposit ID.'});
      const db=adminDb(),{profile}=await authenticateAdmin(req,db);
      if(profile.role!=='generalAdmin')return res.status(403).json({ok:false,error:'Only General Admin can view wallet deposit receipts.'});
      const snap=await db.collection('depositRequests').doc(depositId).get();
      if(!snap.exists)return res.status(404).json({ok:false,error:'Deposit not found.'});
      const data=snap.data()||{},path=String(data.proofPath||''),scope='wallet_'+String(data.uid||'');
      if(!path.startsWith('payment-proofs/'+encodeURIComponent(scope)+'/')||path.includes('..')||path.includes('\\'))
        return res.status(404).json({ok:false,error:'Receipt not found.'});
      const file=getStorage().bucket('tigiray-lottery.firebasestorage.app').file(path),[metadata]=await file.getMetadata();
      const bytes=Number(metadata.size),mime=String(data.proofMime||'');
      if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(mime)||mime!==metadata.contentType||
        !Number.isSafeInteger(bytes)||bytes<1||bytes>(mime==='application/pdf'?2*1024*1024:420*1024))
        return res.status(409).json({ok:false,error:'Receipt metadata is invalid.'});
      const [url]=await file.getSignedUrl({action:'read',expires:Date.now()+60*1000,responseDisposition:'attachment'});
      return res.status(200).json({ok:true,url,mime,expiresInSeconds:60});
    }
    if (!/^[a-f0-9]{40}$/.test(requestId)) {
      return res.status(400).json({ ok: false, error: 'Invalid request ID.' });
    }
    const db = adminDb();
    const { profile } = await authenticateAdmin(req, db);
    const snap = await db.collection('ticketRequests').doc(requestId).get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'Request not found.' });
    const data = snap.data() || {};
    const lotteryId = String(data.lotteryId || '');
    assertLotteryAccess(profile, lotteryId);
    const path = String(data.proofPath || '');
    if (!path || !path.startsWith('payment-proofs/' + encodeURIComponent(lotteryId) + '/') ||
        path.includes('..') || path.includes('\\')) {
      return res.status(404).json({ ok: false, error: 'Receipt not found.' });
    }
    const bucket = getStorage().bucket('tigiray-lottery.firebasestorage.app');
    const file = bucket.file(path);
    const [metadata] = await file.getMetadata();
    const bytes = Number(metadata.size);
    const mime = String(data.proofMime || '');
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mime) ||
        mime !== metadata.contentType || !Number.isSafeInteger(bytes) || bytes < 1 ||
        bytes > (mime === 'application/pdf' ? 2 * 1024 * 1024 : 420 * 1024)) {
      return res.status(409).json({ ok: false, error: 'Receipt metadata is invalid.' });
    }
    const [url] = await file.getSignedUrl({
      action: 'read',
      expires: Date.now() + 60 * 1000,
      responseDisposition: 'attachment'
    });
    return res.status(200).json({ ok: true, url, mime, expiresInSeconds: 60 });
  } catch (error) {
    const status = Number(error?.statusCode || 0);
    if (status >= 400 && status < 500) {
      return res.status(status).json({ ok: false, error: error.message });
    }
    if (error?.code === 404) return res.status(404).json({ ok: false, error: 'Receipt not found.' });
    if (error?.message === 'You are not assigned to this lottery.') {
      return res.status(403).json({ ok: false, error: 'Not authorized for this lottery.' });
    }
    console.error('payment receipt read authorization failed', error);
    return res.status(500).json({ ok: false, error: 'Could not access the receipt.' });
  }
}

// Verify that a reference belongs to a lottery this caller is allowed to
// manage. Server-side lookup distinguishes a missing document (404) from an
// actual permissions failure (403), unlike client Firestore security rules.
async function lookupReference(req, res, body) {
  res.setHeader('Cache-Control', 'no-store');
  const lotteryId = String(body.lotteryId || '').trim();
  const reference = String(body.reference || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(lotteryId) || !reference || reference.length > 180) {
    return res.status(400).json({ ok: false, error: 'Provide the selected lottery and an exact payment reference.' });
  }

  const db = adminDb();
  const { profile } = await authenticateAdmin(req, db);
  if (profile.role === 'lotteryAdmin' &&
      !(Array.isArray(profile.lotteryIds) && profile.lotteryIds.includes(lotteryId))) {
    return res.status(403).json({ ok: false, error: 'You are not assigned to this lottery.' });
  }

  const requestId = sha256('REF:' + reference.toUpperCase()).slice(0, 40);
  const snap = await db.collection('ticketRequests').doc(requestId).get();
  if (!snap.exists || snap.data()?.lotteryId !== lotteryId) {
    return res.status(404).json({
      ok: false, code: 'PAYMENT_NOT_FOUND',
      error: 'No payment found for this reference in the selected lottery. Check the number and try again.'
    });
  }
  const data = snap.data() || {};
  return res.status(200).json({
    ok: true, request: {
      id: requestId,
      name: String(data.name || ''),
      phone: String(data.phone || ''),
      reference: String(data.reference || reference),
      status: String(data.status || 'pending'),
      quantity: Number(data.quantity || 1),
      total: Number(data.total || 0),
      proofMime: String(data.proofMime || ''),
      hasProof: Boolean(data.proofPath),
      createdAt: data.createdAt?.toDate?.().toISOString() || null
    }
  });
}


// General-Admin-only, resumable test-lottery cleanup. It never transfers
// receipt image bytes via Vercel. This deliberately uses an existing API
// function so Hobby deployments do not acquire an additional function.
const CLEANUP_PHASES = [
  'requests', 'tickets', 'receiptClaims', 'autoPayments', 'notifications', 'auditLogs',
  'finalProofs', 'incomingProofs', 'adminAssignments', 'finish'
];
const CLEANUP_BATCH = 30;
function cleanupFailure(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}
async function cleanupCount(collectionRef, field, value) {
  return Number((await collectionRef.where(field, '==', value).count().get()).data().count || 0);
}
async function cleanupPreview(db, lotteryId, lotterySnap) {
  const [requests, approved, tickets, claims, autoPayments, notifications, auditLogs] = await Promise.all([
    cleanupCount(db.collection('ticketRequests'), 'lotteryId', lotteryId),
    Number((await db.collection('ticketRequests').where('lotteryId','==',lotteryId)
      .where('status','==','approved').count().get()).data().count || 0),
    cleanupCount(db.collection('tickets'), 'lotteryId', lotteryId),
    cleanupCount(db.collection('receiptUploadClaims'), 'lotteryId', lotteryId),
    cleanupCount(db.collection('autoPaymentQueue'), 'lotteryId', lotteryId),
    cleanupCount(db.collection('buyerNotificationQueue'), 'lotteryId', lotteryId),
    cleanupCount(db.collection('auditLogs'), 'lotteryId', lotteryId)
  ]);
  return {
    lotteryId, name: String(lotterySnap.data().name || lotteryId),
    lotteryStatus: String(lotterySnap.data().status || ''),
    cleanupInProgress: lotterySnap.data().cleanupInProgress === true,
    cleanupPhase: String(lotterySnap.data().cleanupPhase || ''),
    requests, approved, tickets, claims, autoPayments, notifications, auditLogs,
    warning: 'Deletes lottery requests, issued tickets, receipt files, auto-payment queue entries, notifications and historical lottery audit entries. User accounts and paymentClaims (bank reference anti-reuse ledger) are preserved; a deletion certificate remains.'
  };
}
async function cleanupDeleteDocuments(db, refs) {
  const unique = [...new Map(refs.map(ref => [ref.path, ref])).values()];
  if (!unique.length) return 0;
  // Small atomic batches, not one Vercel request per document.
  // Firebase itself enforces any remaining free-plan quotas.
  const batch = db.batch();
  for (const ref of unique) batch.delete(ref);
  await batch.commit();
  return unique.length;
}
async function cleanupStep(db, lotteryId, lotteryRef, data) {
  const phase = String(data.cleanupPhase || 'requests');
  const nextPhase = async () => {
    const index = CLEANUP_PHASES.indexOf(phase);
    if (index < 0 || index === CLEANUP_PHASES.length - 1)
      throw cleanupFailure('Invalid cleanup phase. Contact technical support.');
    const next = CLEANUP_PHASES[index+1];
    await lotteryRef.update({ cleanupPhase: next });
    return { ok:true, phase:next, advanced:true, processed:0, deletedDocuments:0 };
  };
  const collections = {
    requests:'ticketRequests', tickets:'tickets',
    receiptClaims:'receiptUploadClaims', autoPayments:'autoPaymentQueue',
    notifications:'buyerNotificationQueue', auditLogs:'auditLogs'
  };
  if (collections[phase]) {
    const snap = await db.collection(collections[phase]).where('lotteryId','==',lotteryId)
      .limit(CLEANUP_BATCH).get();
    if (snap.empty) return nextPhase();
    const proofPaths = [];
    if (phase === 'requests') {
      for (const requestDoc of snap.docs) {
        const proofPath = String(requestDoc.data().proofPath || '');
        if (proofPath) {
          const prefix = 'payment-proofs/' + encodeURIComponent(lotteryId) + '/';
          if (!proofPath.startsWith(prefix) || proofPath.includes('..') || proofPath.includes('\\')) {
            throw cleanupFailure('Unsafe receipt path in request ' + requestDoc.id + '. Cleanup stopped.');
          }
          proofPaths.push(proofPath);
        }
      }
    }
    const refs = [];
    for (const item of snap.docs) {
      refs.push(item.ref);
      if (phase === 'requests') {
        const record = item.data();
        const phoneHash = String(record.phoneHash || '') || sha256(normalizePhone(record.phone));
        if (!/^[a-f0-9]{64}$/.test(phoneHash)) {
          throw cleanupFailure('Invalid phone hash in request ' + item.id + '. Cleanup stopped.');
        }
        refs.push(db.collection('publicStatus').doc(phoneHash).collection('requests').doc(item.id));
      }
    }
    const deletedDocuments = await cleanupDeleteDocuments(db, refs);
    // Delete proof objects only after the database batch commits. If GCS removal
    // fails, finalProofs later sweeps this lottery prefix, so cleanup is resumable.
    if (proofPaths.length) {
      const bucket = getStorage().bucket('tigiray-lottery.firebasestorage.app');
      await Promise.all(proofPaths.map(path => bucket.file(path).delete({ignoreNotFound:true})));
    }
    return { ok:true, phase, processed:snap.size, deletedDocuments, removedFiles:proofPaths.length };
  }
  if (phase === 'finalProofs' || phase === 'incomingProofs') {
    const prefix = (phase === 'finalProofs' ? 'payment-proofs/' : 'payment-proof-incoming/') +
      encodeURIComponent(lotteryId) + '/';
    const [files] = await getStorage().bucket('tigiray-lottery.firebasestorage.app').getFiles({
      prefix, autoPaginate:false, maxResults:CLEANUP_BATCH
    });
    if (!files.length) return nextPhase();
    await Promise.all(files.map(file => file.delete({ ignoreNotFound:true })));
    return { ok:true, phase, processed:files.length, deletedDocuments:0, removedFiles:files.length };
  }
  if (phase === 'adminAssignments') {
    const snap = await db.collection('users').where('lotteryIds','array-contains',lotteryId)
      .limit(CLEANUP_BATCH).get();
    if (snap.empty) return nextPhase();
    const batch = db.batch();
    snap.forEach(item => batch.update(item.ref, { lotteryIds: FieldValue.arrayRemove(lotteryId) }));
    await batch.commit();
    return { ok:true, phase, processed:snap.size, deletedDocuments:0 };
  }
  if (phase === 'finish') {
    // A previously issued signed Storage POST remains usable for up to 10
    // minutes. Do a final incoming-file sweep only after those policies expire.
    const started = data.cleanupStartedAt?.toMillis?.() || 0;
    const safeAt = started + 11 * 60 * 1000;
    if (started && Date.now() < safeAt) {
      await lotteryRef.update({ cleanupPhase:'incomingProofs' });
      return { ok:true, phase:'incomingProofs', paused:true,
        waitingUntil:new Date(safeAt).toISOString(), processed:0, deletedDocuments:0 };
    }
    const proofBucket = getStorage().bucket('tigiray-lottery.firebasestorage.app');
    const [requests, tickets, claims, autoPayments, notifications, admins, audit, finals, incoming] = await Promise.all([
      db.collection('ticketRequests').where('lotteryId','==',lotteryId).limit(1).get(),
      db.collection('tickets').where('lotteryId','==',lotteryId).limit(1).get(),
      db.collection('receiptUploadClaims').where('lotteryId','==',lotteryId).limit(1).get(),
      db.collection('autoPaymentQueue').where('lotteryId','==',lotteryId).limit(1).get(),
      db.collection('buyerNotificationQueue').where('lotteryId','==',lotteryId).limit(1).get(),
      db.collection('users').where('lotteryIds','array-contains',lotteryId).limit(1).get(),
      db.collection('auditLogs').where('lotteryId','==',lotteryId).limit(1).get(),
      proofBucket.getFiles({prefix:'payment-proofs/'+encodeURIComponent(lotteryId)+'/',autoPaginate:false,maxResults:1}),
      proofBucket.getFiles({prefix:'payment-proof-incoming/'+encodeURIComponent(lotteryId)+'/',autoPaginate:false,maxResults:1})
    ]);
    if ([requests,tickets,claims,autoPayments,notifications,admins,audit].some(x => !x.empty) ||
        finals[0].length || incoming[0].length) {
      await lotteryRef.update({ cleanupPhase:'requests' });
      return { ok:true, phase:'requests', advanced:true, processed:0, deletedDocuments:0 };
    }
    const batch = db.batch();
    batch.delete(lotteryRef);
    batch.delete(db.collection('autoApprovalActivations').doc(lotteryId));
    batch.create(db.collection('auditLogs').doc(), {
      action:'fullLotteryCleanup', lotteryId, lotteryName:String(data.name || ''),
      startedBy:String(data.cleanupStartedBy || ''), finishedAt:FieldValue.serverTimestamp(),
      note:'Deleted linked lottery data, including historical lottery audit entries. Minimal deletion certificate retained.'
    });
    await batch.commit();
    return { ok:true, done:true, phase:'done', processed:0, deletedDocuments:1 };
  }
  throw cleanupFailure('Unknown cleanup phase. Cleanup stopped.');
}
async function handleLotteryCleanup(req, res, body) {
  res.setHeader('Cache-Control','no-store');
  const action = String(body.action || '');
  const lotteryId = String(body.lotteryId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(lotteryId)) throw cleanupFailure('Invalid lottery ID.');
  const db = adminDb();
  const { caller, profile } = await authenticateAdmin(req, db);
  if (profile.role !== 'generalAdmin') throw cleanupFailure('Only General Admin can delete lotteries.', 403);
  const lotteryRef = db.collection('lotteries').doc(lotteryId);
  const snap = await lotteryRef.get();
  if (!snap.exists) return res.status(404).json({ ok:false, error:'Lottery not found or already deleted.' });
  if (action === 'lottery-cleanup-preview') {
    return res.status(200).json({ ok:true, ...(await cleanupPreview(db,lotteryId,snap)) });
  }
  if (action === 'lottery-cleanup-start') {
    if (body.confirm !== 'DELETE ' + lotteryId || body.acceptIrreversible !== true) {
      throw cleanupFailure('Type DELETE and the full lottery ID to confirm irreversible deletion.');
    }
    await db.runTransaction(async tx => {
      const current = await tx.get(lotteryRef);
      if (!current.exists) throw cleanupFailure('Lottery no longer exists.',404);
      if (current.data().cleanupInProgress) return;
      tx.update(lotteryRef, {
        cleanupInProgress:true, cleanupPhase:'requests', status:'closed',
        cleanupStartedBy:caller.uid, cleanupStartedAt:FieldValue.serverTimestamp()
      });
    });
    return res.status(200).json({ ok:true, started:true });
  }
  if (action === 'lottery-cleanup-step') {
    if (snap.data().cleanupInProgress !== true) {
      throw cleanupFailure('Cleanup was not started or the lottery has already been removed.',409);
    }
    return res.status(200).json(await cleanupStep(db,lotteryId,lotteryRef,snap.data()));
  }
  throw cleanupFailure('Unsupported cleanup action.');
}

// Legacy Preview diagnostics are retired. Never initialize Firebase, mutate
// buyer/audit/queue records or spend provider credits through these routes.
function disabledPreviewDiagnostic(res) {
  res.setHeader('Cache-Control','no-store');
  return res.status(403).json({ok:false,code:'PREVIEW_DIAGNOSTIC_DISABLED',
    error:'Preview payment diagnostics are disabled. Use authorized payment review on the production dashboard.'});
}
async function handleCheckEtPendingMatch(req,res) { return disabledPreviewDiagnostic(res); }
async function handleCheckEtVerification(req,res) { return disabledPreviewDiagnostic(res); }

// Server-owned CBE approval activation. All mutations require a General Admin
// token; Firebase client rules deny this collection for every browser user.
async function handleCbeActivation(req,res,body) {
  res.setHeader('Cache-Control','no-store');
  const db=adminDb();
  const {caller,profile}=await authenticateAdmin(req,db);
  if(profile.role!=='generalAdmin') {
    return res.status(403).json({ok:false,error:'Only General Admin can manage automatic approval.'});
  }
  const lotteryId=String(body.lotteryId||'').trim();
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(lotteryId)) {
    return res.status(400).json({ok:false,error:'Invalid lottery ID.'});
  }
  const {activationRef,configuredCbe,activationMatches,globallyEnabled,enabledFor}=require('../../lib/cbe-auto-activation');
  const lotteryRef=db.collection('lotteries').doc(lotteryId);
  const ref=activationRef(db,lotteryId);
  if(body.action==='cbe-activation-status') {
    const [lot,record]=await Promise.all([lotteryRef.get(),ref.get()]);
    if(!lot.exists)return res.status(404).json({ok:false,error:'Lottery not found.'});
    const lottery=lot.data()||{};
    const activation=record.exists?record.data():null;
    const configured=configuredCbe(lottery);
    return res.status(200).json({
      ok:true,mode:lottery.approvalMode||'manual',
      configured:!!configured,activated:activationMatches(lottery,activation),
      enabled:enabledFor(lottery,activation),globalEnabled:globallyEnabled(),
      paused:activation?.enabled===false,
      accountLast4:configured?.account.slice(-4)||''
    });
  }
  if(process.env.VERCEL_ENV!=='production') {
    return res.status(403).json({ok:false,error:'CBE activation changes are allowed only from production.'});
  }
  if(body.action!=='cbe-activation-set' || typeof body.enabled!=='boolean') {
    return res.status(400).json({ok:false,error:'Invalid automatic approval command.'});
  }
  await db.runTransaction(async tx=>{
    const [lot,previous]=await Promise.all([tx.get(lotteryRef),tx.get(ref)]);
    if(!lot.exists)throw Object.assign(new Error('Lottery not found.'),{statusCode:404});
    const lottery=lot.data()||{};
    if(body.enabled) {
      if(lottery.approvalMode!=='automatic' ||
        lottery.cleanupInProgress===true ||
        !['active','upcoming'].includes(lottery.status)) {
        throw Object.assign(new Error('Only active/upcoming automatic lotteries not being deleted may be activated.'),{statusCode:409});
      }
      const configured=configuredCbe(lottery);
      if(!configured)throw Object.assign(new Error('Configure exactly one real CBE account with its account-holder name before enabling automatic approval.'),{statusCode:409});
      tx.set(ref,{
        version:1,enabled:true,account:configured.account,
        holderKey:configured.holderKey,
        activatedAt:FieldValue.serverTimestamp(),activatedBy:caller.uid
      },{merge:true});
    } else if(previous.exists) {
      tx.update(ref,{enabled:false,pausedAt:FieldValue.serverTimestamp(),pausedBy:caller.uid});
    }
  });
  return res.status(200).json({ok:true,activated:body.enabled});
}

// Secret-authenticated CBE processor for scheduled recovery AND Firebase
// events. No browser caller and never from Vercel Preview.
async function handleAutoCbeWorker(req,res,body={}){
  res.setHeader('Cache-Control','no-store');
  const {checkWorkerSecret,runBatch,runQueueItem}=require('../../lib/cbe-auto-worker');
  if(!checkWorkerSecret(req))return res.status(401).json({ok:false,error:'Unauthorized.'});
  const {cutoverMs}=require('../../lib/cbe-auto-cutover');
  if(process.env.VERCEL_ENV!=='production' ||
     process.env.LOTTERY_CBE_AUTO_APPROVAL_ENABLED!=='true' ||
     !Number.isFinite(cutoverMs()) || Date.now()<cutoverMs()) {
    return res.status(403).json({ok:false,error:'CBE automatic approval is not enabled.'});
  }
  const targeted=String(body.action||'').trim().toLowerCase()==='cbe-auto-worker-one';
  const requestId=String(body.requestId||'').trim();
  if(targeted && !/^[a-f0-9]{40}$/.test(requestId)){
    return res.status(400).json({ok:false,error:'Invalid queue request ID.'});
  }
  const db=adminDb();
  const options={
    approve:async(requestId,lotteryId,reference,guard)=>{
      await approveRequest(db,{uid:'system:checket-cbe'},{role:'generalAdmin'},
        requestId,lotteryId,reference,guard);
    },
    reject:(requestId,lotteryId,reference,rejection)=>
      rejectRequestAutoCbe(db,requestId,lotteryId,reference,rejection)
  };
  const result=targeted
    ? await runQueueItem(db,requestId,options)
    : await runBatch(db,options);
  return res.status(200).json({ok:true,...result});
}

module.exports = async (req, res) => {
  if(req.method==='GET' && req.query?.dm4Auth==='1'){
    res.setHeader('Cache-Control','no-store');
    try{return res.status(200).json({ok:true,tenantId:await require('../../lib/dan-mart/auth.cjs').staffTenant(adminDb())});}
    catch{return res.status(503).json({ok:false,error:'Staff login unavailable.'});}
  }
  if(req.method==='GET' && String(req.query?.adminAuth || '')==='1'){
    res.setHeader('Cache-Control','no-store');
    try{return res.status(200).json({ok:true,tenantId:await adminTenantId(adminDb())});}
    catch{return res.status(503).json({ok:false,error:'Administrator authentication is unavailable.'});}
  }
  if (req.method === 'GET' && String(req.query?.receipt || '') === '1') {
    return servePaymentReceipt(req, res);
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }

  try {
    const body = readBody(req);
    const action = String(body.action || '').trim().toLowerCase();
    if(action==='danmart4'){
      res.setHeader('Cache-Control','private, no-store');
      const db=adminDb();
      return require('../../lib/danmart4-api.cjs').handle(db,getAuth(),readBearer(req),body,res,()=>authenticateAdmin(req,db));
    }
    if(action==='danmart-online'||action==='danmart-manage'){
      res.setHeader('Cache-Control','private, no-store');
      const db=adminDb();
      return require('../../lib/dan-mart/online.cjs').handle(db,getAuth(),readBearer(req),body,res,async()=>{
        const {caller,profile}=await authenticateAdmin(req,db);
        return profile.role==='generalAdmin'?caller:null;
      });
    }
    if(action==='dm4-invitation'){
      res.setHeader('Cache-Control','private, no-store');
      try{
        if(process.env.VERCEL_ENV==='production'&&req.headers.origin==='https://www.tigraylottery.com'&&
           req.headers['content-type']==='application/json'&&JSON.stringify(body).length<2048&&
           await require('../../lib/dan-mart/invitation.cjs').redeem(adminDb(),getAuth(),body))
          return res.status(200).json({ok:true});
      }catch{/* Never log invitation credentials or provider responses. */}
      return res.status(403).json({ok:false});
    }
    if(action==='dm4-manager'||action==='dm4-pair-source'){
      res.setHeader('Cache-Control','private, no-store');
      try{
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||JSON.stringify(body).length>4096)
          return res.status(400).json({ok:false});
        const db=adminDb(),commission=require('../../lib/dan-mart/commission.cjs');
        if(action==='dm4-pair-source')return res.status(200).json({ok:true,...await commission.enroll(db,body)});
        const {caller,profile}=await authenticateAdmin(req,db);
        if(profile.role!=='generalAdmin')return res.status(403).json({ok:false});
        const result=await commission.manager(db,getAuth(),caller,body.payload);
        return res.status(200).json({ok:true,...result});
      }catch(e){
        return res.status([400,401,403,409,423].includes(e.statusCode)?e.statusCode:503)
          .json({ok:false,error:e.safeCode||'management_unavailable'});
      }
    }
    if (action === 'dan-mart') {
      res.setHeader('Cache-Control','no-store');
      return await require('../../lib/dan-mart/api.cjs').handle(adminDb(),getAuth(),readBearer(req),body,res);
    }
    if (['dan-mart-round-4','danmart4'].includes(String(body.lotteryId || '').trim().split('/').filter(Boolean).join('/')))
      return res.status(403).json({ok:false,error:'Dedicated staff workflow required.'});
    if (action === 'cbe-auto-worker' || action === 'cbe-auto-worker-one') return await handleAutoCbeWorker(req, res, body);
    if (action === 'cbe-activation-status' || action === 'cbe-activation-set') return await handleCbeActivation(req,res,body);
    if (action === 'checket-match-pending') return await handleCheckEtPendingMatch(req, res, body);
    if (action === 'checket-verify') return await handleCheckEtVerification(req, res, body);
    if (action === 'lookup-reference') return await lookupReference(req, res, body);
    if (action.startsWith('lottery-cleanup-')) return await handleLotteryCleanup(req, res, body);
    if(action==='save-lottery-awards'){
      if(process.env.VERCEL_ENV!=='production' &&
        !require('../../lib/wallet-runtime-policy').isolatedTarget(process.env))
        return res.status(403).json({ok:false,error:'Award changes are available only in production or an isolated test environment.'});
      const db=adminDb(),{caller}=await authenticateAdmin(req,db);
      res.setHeader('Cache-Control','no-store');
      const awards=await saveLotteryAwards(db,caller.uid,body.lotteryId,body.awards);
      return res.status(200).json({ok:true,awards});
    }
    if(['wallet-finance-summary','wallet-deposit-diagnose','wallet-deposit-history','wallet-customer-balances','wallet-receiving-account-set','wallet-deposit-approve','wallet-deposit-reject','wallet-settle','wallet-refund'].includes(action)){
      const {creditDeposit,rejectManualDeposit,settleObligation,refundWalletPurchase,COMPANY_ID}=require('../../lib/wallet-core');
      const db=adminDb(),{caller,profile}=await authenticateAdmin(req,db);
      res.setHeader('Cache-Control','no-store');
      if(action==='wallet-finance-summary'){
        const [deposits,obligations,settlements,receivingAccount]=await Promise.all([
          profile.role==='generalAdmin'?db.collection('depositRequests').limit(100).get():Promise.resolve({docs:[]}),
          db.collection('walletObligations').limit(200).get(),db.collection('walletSettlements').limit(200).get(),
          require('../../lib/wallet-company-config').readReceiver(db)
        ]);
        const allowed=new Set(profile.lotteryIds||[]);
        const visible=x=>profile.role==='generalAdmin'||allowed.has(String(x.data().lotteryId||''));
        return res.status(200).json({ok:true,
          deposits:deposits.docs.map(x=>({id:x.id,...x.data()})),
          obligations:obligations.docs.filter(visible).map(x=>({id:x.id,...x.data()})),
          settlements:settlements.docs.filter(visible).map(x=>({id:x.id,...x.data()})),
          receivingAccount:profile.role==='generalAdmin'?receivingAccount:{configured:receivingAccount.configured}});
      }
      if(profile.role!=='generalAdmin')throw Object.assign(new Error('Only General Manager may change wallet finances.'),{statusCode:403});

      // Explicit Check.et diagnostics for an already submitted wallet deposit.
      // This is NOT an approval path. It never mutates a wallet or payment ledger.
      if(action==='wallet-deposit-diagnose'){
        const target=require('../../lib/wallet-runtime-policy').assertWalletMutationAllowed('deposit');
        if(target.target==='production')await requireAdminIsolation(db);
        if(body.confirmProviderCall!==true)
          throw Object.assign(new Error('Confirm the Check.et verification charge before continuing.'),{statusCode:400});
        const depositId=String(body.depositId||'').trim();
        if(!/^[a-zA-Z0-9_-]{1,128}$/.test(depositId))
          throw Object.assign(new Error('Invalid deposit identifier.'),{statusCode:400});
        const doc=await db.collection('depositRequests').doc(depositId).get();
        if(!doc.exists)throw Object.assign(new Error('Deposit not found.'),{statusCode:404});
        const deposit=doc.data()||{};
        if(deposit.companyId!==COMPANY_ID||!['pending','rejected','credited'].includes(deposit.status))
          throw Object.assign(new Error('This deposit is not eligible for diagnostics.'),{statusCode:409});
        const account=String(deposit.receivingAccount||'').replace(/\D/g,''),
          holderName=String(deposit.receivingOwner||'').trim();
        if(!/^\d{8,30}$/.test(account)||holderName.length<2)
          throw Object.assign(new Error('Deposit has no valid captured receiving-account details.'),{statusCode:409});
        // Claim the billable check atomically before contacting Check.et.
        await require('../../lib/wallet-checket-diagnostic').claimDiagnosticLookup(db,{
          depositId,actorId:caller.uid});
        const provider=await require('../../lib/checket-verify').verifyCheckEtPayment({
          bank:'cbe',transactionNumber:String(deposit.reference||''),accountNumber:account,
          expectedAmount:Number(deposit.amountSantim||0)/100});
        const {nameKey}=require('../../lib/cbe-auto-eligibility');
        const assessment=require('../../lib/wallet-deposit-verification').assessAutomaticDeposit({
          deposit:{...deposit,status:'pending'},provider,receiver:{account,holderName}});
        return res.status(200).json({ok:true,depositId,
          diagnostic:{
            providerHttpStatus:provider.providerHttpStatus??null,
            providerCode:String(provider.providerCode||'unknown'),
            verified:provider.verified===true,
            providerDuplicate:provider.providerDuplicate===true,
            reportedReferencePresent:!!provider.reportedTransactionNumber,
            reportedReferenceMatches:String(provider.reportedTransactionNumber||'').toUpperCase()===String(deposit.reference||'').toUpperCase(),
            bank:String(provider.reportedBank||''),
            paymentStatus:String(provider.status||''),
            verificationMethod:String(provider.verificationMethod||''),
            amountEtb:provider.amount,
            expectedAmountEtb:Number(deposit.amountSantim||0)/100,
            currency:String(provider.currency||''),
            receiverName:String(provider.receiverName||'').slice(0,120),
            receiverNameMatches:!!nameKey(holderName)&&nameKey(provider.receiverName)===nameKey(holderName),
            receiverAccountStatus:String(provider.receiverAccountStatus||''),
            providerAccountCheck:provider.providerCbeAccountCheck===true,
            meetsAutomaticPaymentChecks:assessment.eligible,
            blockingReasons:assessment.reasons
          }});
      }

      // Read-only, cursor-paginated customer financial history. Never expose this
      // company-wide information to Lottery Admins or client Firestore reads.
      if(action==='wallet-deposit-history'||action==='wallet-customer-balances'){
        const PAGE_SIZE=20;
        const cursor=String(body.cursor||'').trim();
        if(cursor&&!/^[a-zA-Z0-9_-]{1,160}$/.test(cursor))
          throw Object.assign(new Error('Invalid history cursor.'),{statusCode:400});
        const deposits=action==='wallet-deposit-history';
        const collectionName=deposits?'depositRequests':'walletAccounts';
        const collection=db.collection(collectionName);
        const field=deposits?'creditedAt':require('firebase-admin/firestore').FieldPath.documentId();
        let query=collection.orderBy(field,deposits?'desc':'asc').limit(PAGE_SIZE+1);
        if(cursor){
          const marker=await collection.doc(cursor).get();
          if(!marker.exists||marker.data()?.companyId!==COMPANY_ID||
             (deposits&&(marker.data()?.status!=='credited'||!marker.data()?.creditedAt)))
            throw Object.assign(new Error('History cursor is invalid or expired.'),{statusCode:400});
          query=query.startAfter(marker);
        }
        const snapshot=await query.get();
        const page=snapshot.docs.slice(0,PAGE_SIZE);
        const names=await Promise.all(page.map(doc=>{
          const uid=String(doc.data()?.uid||'');
          return uid?db.collection('customerProfiles').doc(uid).get():Promise.resolve(null);
        }));
        const rows=page.filter(doc=>doc.data()?.companyId===COMPANY_ID&&
          (!deposits||doc.data()?.status==='credited')).map(doc=>{
          const data=doc.data()||{},index=page.indexOf(doc),profile=names[index]?.data?.()||{};
          const customer={uid:String(data.uid||''),name:String(profile.name||data.legalName||''),
            phone:String(profile.phone||''),email:String(profile.email||'')};
          if(deposits)return {id:doc.id,...customer,amountSantim:Number(data.amountSantim||0),
            reference:String(data.reference||''),status:'credited',creditedBy:String(data.creditedBy||''),
            creditedAt:data.creditedAt?.toDate?.()?.toISOString?.()||null};
          return {id:doc.id,...customer,balanceSantim:Number(data.balanceSantim||0),
            updatedAt:data.updatedAt?.toDate?.()?.toISOString?.()||null};
        });
        return res.status(200).json({ok:true,rows,
          nextCursor:snapshot.docs.length>PAGE_SIZE?page[page.length-1].id:null,
          pageSize:PAGE_SIZE});
      }

      if(action==='wallet-receiving-account-set'){
        const {isolatedTarget}=require('../../lib/wallet-runtime-policy');
        if(!isolatedTarget(process.env)&&process.env.VERCEL_ENV!=='production')
          throw Object.assign(new Error('Wallet receiving-account changes are disabled outside production or an isolated emulator.'),{statusCode:403});
        if(process.env.VERCEL_ENV==='production')await requireAdminIsolation(db);
        const result=await require('../../lib/wallet-company-config').setReceiver(db,{
          account:body.account,holderName:body.holderName,actorId:caller.uid});
        return res.status(200).json({ok:true,receivingAccount:result});
      }
      const capability={'wallet-deposit-approve':'deposit','wallet-deposit-reject':'deposit','wallet-settle':'settlement','wallet-refund':'refund'}[action];
      const target=require('../../lib/wallet-runtime-policy').assertWalletMutationAllowed(capability);
      if(target.target==='production')await requireAdminIsolation(db);
      if(action==='wallet-deposit-reject'){
        const result=await rejectManualDeposit(db,{depositId:body.depositId,actorId:caller.uid,actorRole:profile.role,reason:body.reason});
        return res.status(200).json({ok:true,...result});
      }
      if(action==='wallet-deposit-approve'){
        const depositId=String(body.depositId||'');
        if(!/^[a-zA-Z0-9_-]{1,128}$/.test(depositId))throw Object.assign(new Error('Invalid deposit identifier.'),{statusCode:400});
        const deposit=await db.collection('depositRequests').doc(depositId).get();
        if(!deposit.exists)throw Object.assign(new Error('Deposit not found.'),{statusCode:404});
        const data=deposit.data()||{};
        if(body.reviewAttestation!=='gm_independent_review'||body.reviewedAmountSantim!==data.amountSantim)
          throw Object.assign(new Error('Confirm independent verification of the exact deposit amount and payment details.'),{statusCode:409});
        const result=await creditDeposit(db,{depositId,actorId:caller.uid,actorRole:profile.role,evidence:{
          bank:'cbe',completed:true,receiverVerified:true,referenceVerified:true,
          verifiedAmountSantim:body.reviewedAmountSantim,currency:'ETB',verificationMethod:'gm_manual_review',
          customerUid:data.uid,verificationPolicy:'receipt_based_v1',reference:data.reference,reviewedBy:caller.uid,
          receivingAccount:data.receivingAccount,receivingOwner:data.receivingOwner,
          reviewAttestation:body.reviewAttestation,reviewedStatus:body.reviewedStatus
        }});
        return res.status(200).json({ok:true,...result});
      }
      if(action==='wallet-settle'){
        const result=await settleObligation(db,{obligationId:String(body.obligationId||''),
          amountSantim:Number(body.amountSantim),actorId:caller.uid,actorRole:profile.role,
          reference:String(body.reference||''),evidence:{mode:body.reviewAttestation==='gm_independent_review'?'gm_manual_review':'',
            reviewedBy:caller.uid,amountSantim:Number(body.amountSantim),reference:String(body.reference||''),
            receivingAccount:String(body.receivingAccount||'').replace(/\D/g,''),
            receivingOwner:String(body.receivingOwner||''),transactionDate:String(body.transactionDate||''),
            reviewNote:String(body.reviewNote||'')}});
        return res.status(200).json({ok:true,...result});
      }
      const result=await refundWalletPurchase(db,{requestId:String(body.requestId||''),actorId:caller.uid,
        actorRole:profile.role,reason:String(body.reason||'')});
      return res.status(200).json({ok:true,...result});
    }
    // Preview may share production Firebase configuration. Never let a Preview
    // dashboard invoke the purchase-review write path (including OCR caching).
    if(process.env.VERCEL_ENV!=='production' &&
      ['review-details','review-save','review-duplicate','review-verify','approve','reject','cancel'].includes(action)) {
      return res.status(403).json({ok:false,error:'Payment review is available only on the production dashboard.'});
    }
    const requestId = String(body.requestId || '').trim();
    const requestedLotteryId = String(body.lotteryId || '').trim();

    if (!requestId) {
      return res.status(400).json({ ok: false, error: 'requestId is required.' });
    }

    if (['review-details','review-save','review-duplicate','review-verify'].includes(action)) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(requestId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestedLotteryId))
        return res.status(400).json({ok:false,error:'Select a valid pending request.'});
      const db = adminDb();
      const {caller,profile} = await authenticateAdmin(req,db);
      assertLotteryAccess(profile,requestedLotteryId);
      res.setHeader('Cache-Control','no-store');
      return res.status(200).json({ok:true,...await reviewAction(db,caller,{...body,action,requestId,lotteryId:requestedLotteryId})});
    }
    if (!['approve', 'reject', 'cancel','reconcile-auto-rejection'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'action must be approve, reject, or cancel.' });
    }

    const db = adminDb();
    const { caller, profile } = await authenticateAdmin(req, db);

    if(action==='reconcile-auto-rejection'){
      const reason=String(body.reason||'').trim().slice(0,300);
      if(!reason)return res.status(400).json({ok:false,error:'Reconciliation reason required.'});
      await reconcileAutomaticRejection(db,caller,profile,requestId,requestedLotteryId,reason);
      return res.status(200).json({ok:true,reconciled:true});
    }

    if (action === 'approve') {
      const result = await approveRequest(
        db,
        caller,
        profile,
        requestId,
        requestedLotteryId,
        '', null, {...reviewInput(body,true),revision:body.revision}
      );

      return res.status(200).json({
        ok: true,
        approved: true,
        request: result
      });
    }

    if (action === 'reject') {
      const reason = String(body.reason || '').trim().slice(0, 300);
      if (!reason) return res.status(400).json({ ok: false, error: 'Rejection reason required.' });
      await rejectRequest(db, caller, profile, requestId, requestedLotteryId, reason,body.correctedReference ? {...reviewInput(body),revision:body.revision} : null);
      return res.status(200).json({ ok: true, rejected: true });
    }
    const reason = String(
      body.reason || 'Approved in error.'
    ).trim().slice(0, 300) || 'Approved in error.';

    await cancelApproval(
      db,
      caller,
      profile,
      requestId,
      reason
    );

    return res.status(200).json({
      ok: true,
      cancelled: true
    });
  } catch (error) {
    console.error('admin approvals error', {code:error?.code,statusCode:error?.statusCode});

    const message = String(
      error?.message || 'Could not complete the approval action.'
    );

    const status = Number(error?.statusCode || 0);
    if (status >= 400 && status < 500) {
      return res.status(status).json({ ok: false, error: message });
    }

    if (
      error?.code === 8 ||
      message.includes('RESOURCE_EXHAUSTED') ||
      message.includes('Quota exceeded')
    ) {
      return res.status(429).json({
        ok: false,
        error: 'Firestore is temporarily out of quota or capacity. Please try the approval again after the Firestore quota window resets.'
      });
    }

    if (
      message.includes('Already exists') ||
      error?.code === 6 ||
      error?.code === 'already-exists'
    ) {
      return res.status(409).json({
        ok: false,
        error: 'A ticket-number collision was detected. No existing ticket was overwritten. Please repair the lottery counter before approving this request.'
      });
    }

    if (
      message === 'Request not found.' ||
      message === 'Lottery not found.' ||
      message === 'This request has already been reviewed.' ||
      message === 'Only approved requests can be cancelled.'
    ) {
      return res.status(409).json({ ok: false, error: message });
    }

    return res.status(500).json({
      ok: false,
      error: message
    });
  }
};

// Expose the same production transaction function only to Firebase emulator tests.
// Never add an unauthenticated HTTP action for this helper.
if (process.env.FIRESTORE_EMULATOR_HOST) {
  module.exports._approveRequestForEmulator = approveRequest;
  module.exports._rejectRequestAutoCbeForEmulator = rejectRequestAutoCbe;
  module.exports._saveLotteryAwardsForEmulator = saveLotteryAwards;
}
