'use strict';

const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret, defineString } = require('firebase-functions/params');
const { beforeEmailSent, HttpsError } = require('firebase-functions/v2/identity');
const { getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const logger = require('firebase-functions/logger');
const { dispatchQueuedCbePayment } = require('./dispatch');
const { blocksPublicRecoveryEmail } = require('./admin-recovery-policy');
const {COLLECTION,deliverCustomerRecovery,sendRecoveryViaResend}=require('./customer-password-recovery');

exports.blockPublicAdminRecovery=beforeEmailSent({region:'us-east1'},event=>{
  if(blocksPublicRecoveryEmail(event))
    throw new HttpsError('permission-denied','Use the account recovery process on the Tigray Lottery site.');
});

const recoveryMailKey=defineSecret('CUSTOMER_RECOVERY_RESEND_API_KEY');
const recoveryFrom=defineString('CUSTOMER_RECOVERY_FROM_EMAIL');
exports.deliverCustomerPasswordRecovery=onDocumentCreated({
  document:COLLECTION+'/{jobId}',region:'us-central1',secrets:[recoveryMailKey],retry:false,
  timeoutSeconds:30,maxInstances:5
},async event=>{
  if(!event.data)return;
  const app=getApps().find(a=>a.name==='[DEFAULT]')||initializeApp();
  await deliverCustomerRecovery(getFirestore(app),event.data.ref,{
    getDefaultAuth:()=>getAuth(app),sendMail:(email,link,id)=>sendRecoveryViaResend(email,link,id,{
      key:recoveryMailKey.value(),from:recoveryFrom.value()
    })
  });
});

// Must contain the SAME value as the production Vercel secret. Never expose
// this value to browsers, GitHub Actions logs, or source code.
const cbeWorkerSecret = defineSecret('LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET');

// An eligible checkout already creates this queue record in the same Firestore
// transaction as the ticket request. Only new records initiate a dispatch.
// Existing leases, manual review and bank verification remain in Vercel.
exports.dispatchCbeAutoApproval = onDocumentCreated({
  document: 'autoPaymentQueue/{requestId}',
  region: 'us-central1',
  secrets: [cbeWorkerSecret],
  timeoutSeconds: 120,
  memory: '256MiB',
  maxInstances: 20,
  concurrency: 10,
  retry: false
}, async (event) => {
  const requestId = event.params?.requestId;
  const queue = event.data?.data();
  if (!queue || queue.state !== 'pending' || queue.requestId !== requestId) return;

  // The event may be delivered more than once. The protected Vercel endpoint
  // atomically leases this request and blocks duplicate approval.
  const report = await dispatchQueuedCbePayment(requestId, cbeWorkerSecret.value());
  logger.info('CBE queue dispatch completed', {
    processed: report.processed,
    approved: report.approved,
    manual_review: report.manual_review,
    retry: report.retry
  });
});
