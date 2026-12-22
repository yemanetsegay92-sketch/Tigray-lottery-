const {normalizePaymentReference,assertReferenceUnusedAtCheckout}=require('../../lib/payment-claims');
const crypto = require('crypto');
const {assertPurchaseEvidence,assertUploadAllowed,customerEvidenceMode}=require('../../lib/payment-evidence-mode');
const { getStorage } = require('firebase-admin/storage');
const { getAuth } = require('firebase-admin/auth');
const { BUCKET: PRIVATE_BUCKET, TYPES, POLICY_TTL_MS, FINISH_TTL_MS, signToken, receiptPath, verifyToken, validateStagedFile, sha256: proofHash } = require('./_receipt-upload');
const { adminDb, validateTelegramInitData, FieldValue } = require('../telegram/_lib');
const { usesAutomaticApproval } = require('../../lib/lottery-approval-mode');
const { assertReasonableBody, enforcePublicPurchaseLimit, readVercelClientIp } = require('../../lib/public-purchase-guard');
const { adminRecoveryVerified, requireAdminIsolation } = require('../../lib/admin-auth');
const { RESET_STATE, recoverySessionAllowed } = require('../../functions/customer-recovery-token');

const BUCKET = 'tigiray-lottery.firebasestorage.app';

function normalizePhone(phone) {
  return String(phone || '').replace(/[^0-9+]/g, '').replace(/^\+251/, '0').trim();
}
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try { return JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body)); }
  catch { throw Object.assign(new Error('Invalid request body.'), { statusCode: 400 }); }
}
function badRequest(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}
function readBearer(req){
  const value=String(req.headers?.authorization||'');
  return value.startsWith('Bearer ')?value.slice(7):'';
}
async function authenticateCustomer(req){
  const token=readBearer(req);
  if(!token)throw Object.assign(new Error('Sign in with a verified phone number or email address.'),{statusCode:401});
  // Wallet routes may be the first Firebase Admin call in a cold Vercel function.
  // Initialize the default Admin app before obtaining its Authentication service.
  const db=adminDb();
  let auth;
  try{auth=await getAuth().verifyIdToken(token,true);}
  catch{throw Object.assign(new Error('Sign in again before accessing the wallet.'),{statusCode:401});}
  if(auth.firebase?.tenant!=null)
    throw Object.assign(new Error('Only customer authentication can access wallets.'),{statusCode:403});
  const age=Math.floor(Date.now()/1000)-Number(auth.auth_time||0);
  if(!Number.isFinite(age)||age<0||age>12*60*60)
    throw Object.assign(new Error('Sign in again before accessing the wallet.'),{statusCode:401});
  const [adminProfile,recovery]=await Promise.all([
    db.collection('users').doc(auth.uid).get(),db.collection(RESET_STATE).doc(auth.uid).get()
  ]);
  if(!recoverySessionAllowed(recovery.data(),auth.auth_time))
    throw Object.assign(new Error('Sign in again before accessing the wallet.'),{statusCode:401});
  if(adminProfile.exists&&['generalAdmin','lotteryAdmin'].includes(adminProfile.data()?.role))
    throw Object.assign(new Error('Administrator identities cannot access customer wallets.'),{statusCode:403});
  if(auth.phone_number)return {...auth,phone_number_verified:true};
  if(auth.email&&auth.email_verified===true)return auth;
  throw Object.assign(new Error('Verify your email address or phone number before creating a wallet.'),{statusCode:403});
}
async function handleWalletAction(req,res,body){
  const wallet=require('../../lib/wallet-core');
  const {registerCustomer,createDepositRequest,purchaseWithWallet,COMPANY_ID}=wallet;
  if(body.action==='wallet-status'){
    const db=adminDb();
    const capabilities=require('../../lib/wallet-runtime-policy').walletCapabilities(process.env,await adminRecoveryVerified(db));
    const receiver=await require('../../lib/wallet-company-config').readReceiver(db);
    return res.status(200).json({ok:true,capabilities:{
      registration:capabilities.registration,
      deposits:capabilities.deposit&&receiver.configured,
      purchases:capabilities.purchase
    },receivingAccount:receiver});
  }
  const capability={
    'wallet-register':'registration','wallet-authorize-receipt-upload':'deposit',
    'wallet-deposit':'deposit','wallet-purchase':'purchase'
  }[body.action];
  const target=capability?require('../../lib/wallet-runtime-policy').assertWalletMutationAllowed(capability):null;
  const auth=await authenticateCustomer(req),db=adminDb();
  if(target?.target==='production')await requireAdminIsolation(db);
  if(body.action==='wallet-authorize-receipt-upload'){
    return authorizeWalletReceiptUpload(auth,body,res);
  }
  if(body.action==='wallet-register'){
    const result=await registerCustomer(db,{uid:auth.uid,auth,name:body.name,contactPhone:body.contactPhone});
    return res.status(200).json({ok:true,customer:result});
  }
  if(body.action==='wallet-summary'){
    const [profile,wallet,deposits,ledger]=await Promise.all([
      db.collection('customerProfiles').doc(auth.uid).get(),
      db.collection('walletAccounts').doc(COMPANY_ID+'_'+auth.uid).get(),
      db.collection('depositRequests').where('uid','==',auth.uid).limit(25).get(),
      db.collection('walletLedger').where('uid','==',auth.uid).limit(50).get()
    ]);
    if(!profile.exists)throw Object.assign(new Error('Register the customer wallet first.'),{statusCode:404});
    return res.status(200).json({ok:true,profile:{name:profile.data().name,phone:profile.data().phone,email:profile.data().email||''},
      balanceSantim:Number(wallet.data()?.balanceSantim||0),
      deposits:deposits.docs.map(x=>({id:x.id,status:x.data().status,amountSantim:x.data().amountSantim,reference:x.data().reference})),
      ledger:ledger.docs.map(x=>({id:x.id,type:x.data().type,amountSantim:x.data().amountSantim,lotteryId:x.data().lotteryId||''}))});
  }
  if(body.action==='wallet-deposit'){
    const receiver=await require('../../lib/wallet-company-config').readReceiver(db);
    if(!receiver.configured)throw Object.assign(new Error('Wallet deposits are unavailable until the official CBE receiving account is configured.'),{statusCode:503});
    const scope='wallet_'+auth.uid;
    const proof=body.proofUploadToken?verifyToken(body.proofUploadToken,scope):null;
    if(!proof)throw badRequest('Upload the original CBE PDF or screenshot. Transaction-number-only deposits are not accepted.');
    const bucket=getStorage().bucket(BUCKET),staged=await validateStagedFile(bucket,proof);
    const finalPath='payment-proofs/'+encodeURIComponent(scope)+'/'+proof.session+'.'+TYPES[proof.mime].ext;
    const finalFile=bucket.file(finalPath);
    await staged.file.copy(finalFile,{preconditionOpts:{ifGenerationMatch:0}});
    await staged.file.delete({ignoreNotFound:true,ifGenerationMatch:staged.generation}).catch(()=>{});
    let receipt,depositCreated=false;
    try{
      receipt=await require('../../lib/checket-private-receipt').readFinalReceipt({lotteryId:scope,proofPath:finalPath,proofMime:proof.mime});
      const extraction=await require('../../lib/cbe-receipt-reference').extractReferenceFromReceipt({...receipt,bank:'cbe'});
      if(!extraction.ok)throw badRequest('Deposit not submitted: we could not read one clear CBE transaction reference. Upload the original PDF or a clearer screenshot and try again.');
      const receiptSha256=sha256(receipt.buffer);
      const result=await createDepositRequest(db,{uid:auth.uid,auth,amountEtb:body.amountEtb,
        reference:extraction.reference,legalName:body.legalName,receiver,
        proof:{path:finalPath,mime:proof.mime,bytes:receipt.buffer.length,md5:staged.md5,sha256:receiptSha256,extraction}});
      depositCreated=result.created;
      if(!result.created)await finalFile.delete({ignoreNotFound:true}).catch(()=>{});
      let automaticCredit=false,automaticRejection=null,automaticReviewReasons=[];
      let fingerprint,provider;
      const {assessAutomaticDeposit,automaticDepositRejection,duplicateDepositRejection,automaticDepositEnabled}=require('../../lib/wallet-deposit-verification');
      if(result.created&&automaticDepositEnabled()){
        try{
          const claim=await wallet.claimAutomaticDepositVerification(db,{depositId:result.depositId,uid:auth.uid,receiptSha256});
          if(!claim.claimed){automaticReviewReasons=[claim.state];}
          else{
            fingerprint=claim.fingerprint;
            const deposit=claim.deposit;
            provider=await require('../../lib/checket-verify').verifyCheckEtPayment({
              bank:'cbe',receiptFile:receipt,accountNumber:deposit.receivingAccount,
              expectedAmount:deposit.amountSantim/100});
            const automatic={fingerprint,provider};
            const assessment=assessAutomaticDeposit({deposit,provider,
              receiver:{account:deposit.receivingAccount,holderName:deposit.receivingOwner}});
            automaticReviewReasons=assessment.reasons;
            let rejection=automaticDepositRejection({deposit,provider,receiptBound:true});
            if(!rejection&&assessment.eligible){
              try{
                await wallet.creditDeposit(db,{depositId:result.depositId,
                  automatic,actorId:'system_auto_deposit',actorRole:'trustedAutoWorker'});
                automaticCredit=true;
              }catch(error){
                if(error.code!=='PAYMENT_REFERENCE_CLAIMED')throw error;
                rejection=duplicateDepositRejection;
              }
            }
            if(rejection){
              const rejected=await wallet.rejectAutomaticDeposit(db,{depositId:result.depositId,rejection,automatic});
              if(!rejected.alreadyProcessed)automaticRejection=rejected.rejection;
            }
            else if(!automaticCredit)await wallet.finishAutomaticDepositVerification(db,{depositId:result.depositId,
              fingerprint,provider,reasons:automaticReviewReasons});
          }
        }catch(error){
          automaticReviewReasons=['provider_unavailable_or_unverified'];
          if(fingerprint)await wallet.finishAutomaticDepositVerification(db,{depositId:result.depositId,
            fingerprint,provider,reasons:automaticReviewReasons}).catch(()=>{});
          console.error('wallet auto deposit held for review',{statusCode:error?.statusCode,code:error?.code});
        }
      }
      const status=automaticCredit?'credited':automaticRejection?'rejected':result.status;
      return res.status(status==='pending'?202:200).json({ok:true,...result,status,automaticCredit,automaticReviewReasons,
        message:automaticCredit?'Deposit verified and credited.':automaticRejection?'Deposit rejected: '+automaticRejection.reason:
          !result.created?'This deposit was already submitted. Current status: '+status+'.':'Deposit submitted for payment review.'});
    }catch(error){
      if(!depositCreated)await finalFile.delete({ignoreNotFound:true}).catch(()=>{});
      throw error;
    }
  }
  if(body.action==='wallet-purchase'){
    const result=await purchaseWithWallet(db,{uid:auth.uid,lotteryId:String(body.lotteryId||''),
      requestKey:String(body.requestKey||''),quantity:Number(body.quantity)});
    return res.status(200).json({ok:true,...result});
  }
  throw badRequest('Unknown wallet action.');
}
async function authorizeWalletReceiptUpload(auth,body,res){
  const mime=String(body.mime||'').toLowerCase().trim(),size=Number(body.bytes);
  if(!TYPES[mime])throw badRequest('Choose a JPG, PNG, WebP or PDF receipt.');
  if(!Number.isInteger(size)||size<1||size>TYPES[mime].max)throw badRequest('Receipt is too large. Images: 420 KB maximum; PDF: 2 MB maximum.');
  const scope='wallet_'+auth.uid,session=crypto.randomBytes(16).toString('hex');
  const path=receiptPath(scope,session,TYPES[mime].ext);
  const [policy]=await getStorage().bucket(PRIVATE_BUCKET).file(path).generateSignedPostPolicyV4({
    expires:Date.now()+POLICY_TTL_MS,
    fields:{'Content-Type':mime,'success_action_status':'204','x-goog-meta-proofsession':session},
    conditions:[['content-length-range',1,TYPES[mime].max+64*1024],['eq','$Content-Type',mime],['eq','$x-goog-meta-proofsession',session]]
  });
  return res.status(200).json({ok:true,uploadUrl:policy.url,fields:policy.fields,
    proofUploadToken:signToken({v:1,lotteryId:scope,mime,session,path,exp:Date.now()+FINISH_TTL_MS}),
    expiresInSeconds:POLICY_TTL_MS/1000});
}
// Same function handles authorization and checkout to fit Vercel Hobby's
// 12-serverless-functions deployment limit.
async function authorizeReceiptUpload(body, res) {
  const lotteryId = String(body.lotteryId || '').trim();
  const mime = String(body.mime || '').toLowerCase().trim();
  const size = Number(body.bytes);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(lotteryId)) throw badRequest('Invalid lottery ID.');
  if (!TYPES[mime]) throw badRequest('Choose a JPG, PNG, WebP or PDF receipt.');
  if (!Number.isInteger(size) || size < 1 || size > TYPES[mime].max) {
    throw badRequest('Receipt is too large. Images: 420 KB maximum; PDF: 2 MB maximum.');
  }
  const db = adminDb();
  const snap = await db.collection('lotteries').doc(lotteryId).get();
  if (!snap.exists || snap.data()?.status !== 'active') throw badRequest('Lottery is not open.');
  assertUploadAllowed(snap.data());
  const session = crypto.randomBytes(16).toString('hex');
  const path = receiptPath(lotteryId, session, TYPES[mime].ext);
  const [policy] = await getStorage().bucket(PRIVATE_BUCKET).file(path).generateSignedPostPolicyV4({
    expires: Date.now() + POLICY_TTL_MS,
    fields: {
      'Content-Type': mime,
      'success_action_status': '204',
      'x-goog-meta-proofsession': session
    },
    conditions: [
      // Small allowance for multipart boundary/metadata. Stored object strictly
      // checked against 420 KB / 2 MB maximum on finalize.
      ['content-length-range', 1, TYPES[mime].max + 64 * 1024],
      ['eq', '$Content-Type', mime],
      ['eq', '$x-goog-meta-proofsession', session]
    ]
  });
  const proofUploadToken = signToken({
    v: 1, lotteryId, mime, session, path, exp: Date.now() + FINISH_TTL_MS
  });
  return res.status(200).json({
    ok: true, uploadUrl: policy.url, fields: policy.fields,
    proofUploadToken, expiresInSeconds: POLICY_TTL_MS / 1000
  });
}

module.exports = (req, res) => createRequest(req, res);

async function createRequest(req, res, submission = null) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  try {
    const body = submission ? submission.body : readBody(req);
    res.setHeader('Cache-Control','no-store');
    assertReasonableBody(req, body);
    if (['dan-mart-round-4','danmart4'].includes(String(body.lotteryId || '').trim().split('/').filter(Boolean).join('/'))) {
      return res.status(403).json({ok:false,error:'Staff submissions only.'});
    }
    if (!submission && body.action === 'yoas-submit-test-222') {
      return require('../../lib/yoas/submit.cjs').submit(req,res,body,adminDb,
        context=>createRequest(req,res,context));
    }
    if(['customer-password-reset','customer-password-redeem'].includes(body.action)){
      const {normalizedRecoveryEmail,enqueueCustomerRecovery,reserveRedemption}=require('../../functions/customer-password-recovery');
      const {validRecoveryToken,validNewPassword,redeemRecoveryToken}=require('../../functions/customer-recovery-token');
      const redeem=body.action==='customer-password-redeem';
      const email=normalizedRecoveryEmail(body.email);
      const invalidLink='This reset link is invalid or expired. Request a new link or contact support.';
      if(redeem&&(!validRecoveryToken(body.token)||!validNewPassword(body.password)||Object.keys(body).length!==3))
        return res.status(400).json({ok:false,error:invalidLink});
      if(!redeem&&(!email||Object.keys(body).length!==2))return res.status(400).json({ok:false,error:'Enter a valid customer email.'});
      const local=process.env.LOCAL_EMULATOR_ONLY==='true';
      if(local)require('../../lib/local-emulator-guard').assertLocalEmulatorEnvironment();
      const ip=local?req.socket.remoteAddress:readVercelClientIp(req);
      const pepper=process.env.CUSTOMER_RECOVERY_RATE_LIMIT_PEPPER||'';
      if((!local&&process.env.VERCEL_ENV!=='production')||process.env.CUSTOMER_PASSWORD_RECOVERY_ENABLED!=='true'||
         !ip||Buffer.byteLength(pepper)<32)
        return res.status(503).json({ok:false,error:'Customer password recovery is temporarily unavailable.'});
      try{
        const db=adminDb();
        if(redeem){
          if(!await reserveRedemption(db,{ip,pepper}))return res.status(429).json({ok:false,error:'Too many attempts. Try again later.'});
          if(!await redeemRecoveryToken(db,getAuth(),{token:body.token,password:body.password}))
            return res.status(400).json({ok:false,error:invalidLink});
          return res.status(200).json({ok:true});
        }
        await enqueueCustomerRecovery(db,{email,ip,pepper});
      }
      catch{ return res.status(503).json({ok:false,error:'Customer password recovery is temporarily unavailable.'}); }
      return res.status(202).json({ok:true});
    }
    if(String(body.action||'').startsWith('wallet-'))return await handleWalletAction(req,res,body);
    if(body.action==='purchase-evidence-policy'){
      const lotteryId=String(body.lotteryId||'').trim();
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(lotteryId))throw badRequest('Invalid lottery ID.');
      const snap=await adminDb().collection('lotteries').doc(lotteryId).get();
      if(!snap.exists||snap.data()?.status!=='active')throw badRequest('Lottery is not open.');
      return res.status(200).json({ok:true,mode:customerEvidenceMode(snap.data())});
    }
    if (body.action === 'authorize-receipt-upload') {
      await enforcePublicPurchaseLimit(req, 'upload', adminDb);
      return await authorizeReceiptUpload(body, res);
    }
    const lotteryId = String(body.lotteryId || '').trim();
    const name = String(body.name || '').trim();
    const phone = normalizePhone(body.phone);
    const reference = String(body.reference || '').trim();
    const quantity = Number(body.quantity || 1);
    if (body.paymentProofData) throw badRequest('Receipt upload has changed. Please refresh the checkout page.');
    const proof = body.proofUploadToken ? verifyToken(body.proofUploadToken, lotteryId) : null;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) {
      throw badRequest('You can request a maximum of 5 tickets per purchase.');
    }
    if (!lotteryId || !name || !phone || name.length > 150 || phone.length > 24) {
      throw badRequest('Please complete the required fields.');
    }
    if (reference.length > 180) throw badRequest('Transaction reference is too long.');
    if (!reference && !proof) throw badRequest('Enter a transaction reference OR upload a receipt.');
    const telegramInitData = String(body.telegramInitData || '');
    let telegramUser = null;
    if (telegramInitData) telegramUser = validateTelegramInitData(telegramInitData).user;

    await enforcePublicPurchaseLimit(req, 'submit', adminDb);
    const db = adminDb();
    const lotterySnap = await db.collection('lotteries').doc(lotteryId).get();
    if (submission && !lotterySnap.exists) throw badRequest('Lottery unavailable.');
    if (!lotterySnap.exists) return res.status(404).json({ ok: false, error: 'Lottery not found.' });
    const lottery = lotterySnap.data();
    if (lottery.status !== 'active') throw badRequest('This lottery is not currently open.');
    assertPurchaseEvidence(lottery,reference,proof);
    const price = Number(lottery.price || 0);
    if (!Number.isFinite(price) || price <= 0) throw badRequest('Lottery price is not configured correctly.');
    const total = price * quantity;
    // Fast reject before any receipt work; the acceptance transaction repeats this read.
    // Validate a private GCS object with metadata and small byte-range reads.
    // Browser uploads bypass Vercel; bounded finalized bytes are read server-side for OCR.
    const bucket = proof ? getStorage().bucket(BUCKET) : null;
    const staged = proof ? await validateStagedFile(bucket, proof) : null;
    try{await db.runTransaction(tx=>assertReferenceUnusedAtCheckout(tx,db,reference));}
    catch(error){
      if(staged)await staged.file.delete({ignoreNotFound:true,ifGenerationMatch:staged.generation}).catch(()=>{});
      throw error;
    }
    // Reference-based duplicate detection is unchanged. Proof-only duplicates
    // use GCS MD5 if present, otherwise the per-upload random session ID.
    const requestId = reference
      ? sha256('REF:' + reference.toUpperCase()).slice(0, 40)
      : sha256('PROOF:' + (staged.md5 || proof.session)).slice(0, 40);
    const proofUploadToken = crypto.randomBytes(32).toString('hex');
    // Short, single-use secret for a Telegram deep link (64-character start-parameter limit).
    const buyerLinkToken = crypto.randomBytes(10).toString('hex');
    const requestRef = db.collection('ticketRequests').doc(requestId);
    const phoneHash = sha256(phone);
    const publicRef = db.collection('publicStatus').doc(phoneHash).collection('requests').doc(requestId);
    const requestData = {
      lotteryId, lotteryName: String(lottery.name || lotteryId), name, phone, reference,
      quantity, price, total, status: 'pending', ticketNumbers: [],
      phoneHash, proofUploadTokenHash: sha256(proofUploadToken),
      buyerLinkTokenHash: sha256(buyerLinkToken),
      createdAt: FieldValue.serverTimestamp()
    };
    if (telegramUser) {
      requestData.telegramChatId = String(telegramUser.id);
      requestData.telegramUserId = String(telegramUser.id);
      requestData.telegramUsername = String(telegramUser.username || '');
      requestData.telegramFirstName = String(telegramUser.first_name || '');
    }
    let file = null;
    let uploadClaimRef = null;
    if (proof) {
      // Signed upload grants access only to /incoming/. Copy the verified
      // object to an unguessable, *unwritable* final path before committing.
      // A second POST using the same temporary signed policy cannot modify
      // an approved admin receipt.
      const finalPath = 'payment-proofs/' + encodeURIComponent(lotteryId) + '/' +
        requestId + '-' + proof.session + '.' + (proof.mime === 'application/pdf' ? 'pdf' :
          proof.mime === 'image/png' ? 'png' : proof.mime === 'image/webp' ? 'webp' : 'jpg');
      file = bucket.file(finalPath);
      try {
        await staged.file.copy(file, { preconditionOpts: { ifGenerationMatch: 0 } });
      } catch (error) {
        if (error.code === 412) throw badRequest('This receipt was already submitted. Please choose it again.');
        throw error;
      }
      // Deleting staged bytes frees storage. The finalized copy is never
      // authorized by the client's temporary signed upload policy.
      try { await staged.file.delete({ ignoreNotFound: true, ifGenerationMatch: staged.generation }); }
      catch (error) {
        if (submission) throw error;
        console.error('staged proof cleanup failed:', error);
      }
      Object.assign(requestData, {
        proofPath: finalPath,
        proofMime: proof.mime,
        proofBytes: staged.bytes,
        proofOriginalBytes: Number(body.paymentProofOriginalBytes) || staged.bytes,
        proofMd5: staged.md5,
        proofUploadedAt: FieldValue.serverTimestamp()
      });
      uploadClaimRef = db.collection('receiptUploadClaims').doc(proofHash(proof.session));
    }
    try {
      // This additional constraint runs only in the disposable YOAS emulator.
      const lab = !submission && process.env.YOAS_BRIDGE_LAB === 'true' && process.env.GCLOUD_PROJECT === 'demo-yoas-intake' &&
        process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080' && db.projectId === 'demo-yoas-intake';
      let labDigest, receiptExtraction=null;
      if(proof && process.env.LOTTERY_CBE_RECEIPT_OCR_ENABLED==='true' && require('../../lib/cbe-auto-eligibility').cbeAccounts(lottery).length){
        const receipt=await require('../../lib/checket-private-receipt').readFinalReceipt(requestData);
        if (lab) labDigest=sha256(receipt.buffer);
        // The server has already run OCR on the authenticated Telegram bytes.
        // Reuse its result only when the finalized private file matches exactly.
        if (submission && sha256(receipt.buffer)!==submission.digest) throw badRequest('Proof changed.');
        receiptExtraction=submission ? submission.extraction :
          await require('../../lib/cbe-receipt-reference').extractReferenceFromReceipt({...receipt,bank:'cbe'});
        requestData.receiptExtraction=receiptExtraction;
      }
      requestData.originalCustomerReference=reference;
      await db.runTransaction(async tx => {
        await assertReferenceUnusedAtCheckout(tx,db,normalizePaymentReference(reference));
        if(receiptExtraction?.ok)await assertReferenceUnusedAtCheckout(tx,db,receiptExtraction.reference);
        const [existing, currentLottery, activationSnap] = await Promise.all([
          tx.get(requestRef), tx.get(db.collection('lotteries').doc(lotteryId)),
          tx.get(require('../../lib/cbe-auto-activation').activationRef(db,lotteryId))
        ]);
        if (!currentLottery.exists || currentLottery.data().status !== 'active' ||
            currentLottery.data().cleanupInProgress === true) {
          throw badRequest('This lottery is closed or being removed. No new purchases are accepted.');
        }
        if (existing.exists) throw new Error('DUPLICATE_REFERENCE');
        if (lab && !await require('../../lib/yoas/checkout-policy.cjs').matchesReservation({
          db, tx, lottery:currentLottery.data(), activation:activationSnap.data(),
          order:requestData, session:proof?.session, digest:labDigest
        })) throw Object.assign(Error('Isolated checkout no longer matches its reservation.'), {statusCode:412});
        if (submission) await submission.commit({tx,lottery:currentLottery.data(),
          activation:activationSnap.data(),requestId,order:requestData});
        if (uploadClaimRef) tx.create(uploadClaimRef, {
          requestId, lotteryId, createdAt: FieldValue.serverTimestamp()
        });
        tx.create(requestRef, requestData);
        // Queue only with matching server-owned CBE activation and the
        // global emergency shutdown still enabled. Preview never queues.
        const {enabledFor}=require('../../lib/cbe-auto-activation');
        const {cbeAccounts}=require('../../lib/cbe-auto-eligibility');
        const cbe=cbeAccounts(currentLottery.data());
        if(usesAutomaticApproval(currentLottery.data()) &&
          enabledFor(currentLottery.data(),activationSnap.exists?activationSnap.data():null) && cbe.length===1 &&
          String(cbe[0].holderName||'').trim()) {
          tx.create(db.collection('autoPaymentQueue').doc(requestId),{
            lotteryId,requestId,state:'pending',attempts:0,
            nextAttemptAt:FieldValue.serverTimestamp(),
            createdAt:FieldValue.serverTimestamp()
          });
        }
        tx.create(publicRef, {
          lotteryId, lotteryName: String(lottery.name || lotteryId),
          phoneLast4: phone.slice(-4), quantity, total, status: 'pending',
          ticketNumbers: [], createdAt: FieldValue.serverTimestamp()
        });
      });
    } catch (error) {
      if (!submission && file) { try { await file.delete({ ignoreNotFound: true }); } catch (cleanupError) { console.error('proof cleanup failed', cleanupError); } }
      throw error;
    }
    if (submission) return {status:'submitted',quantity,amountMinor:total*100};
    return res.status(200).json({ ok: true, created: true, requestId, total, proofUploadToken, buyerLinkToken });
  } catch (error) {
    if (submission) throw error;
    if (error?.message === 'DUPLICATE_REFERENCE' || error?.code === 6 || error?.code === 'already-exists') {
      return res.status(409).json({ ok: false, error: 'This payment reference or receipt has already been submitted.' });
    }
    if (Number(error?.statusCode) === 429) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds || 60));
    }
    if (Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 500) return res.status(error.statusCode).json({ ok: false, error: error.message });
    if (Number(error?.statusCode) === 503) return res.status(503).json({ ok: false, error: error.message });
    console.error('create-request error:', error);
    return res.status(500).json({ ok: false, error: 'Could not submit request. Please try again.' });
  }
};
