'use strict';
const {createHash}=require('node:crypto');
const {enabledFor}=require('../cbe-auto-activation');
const {assertUploadAllowed}=require('../payment-evidence-mode');
const {target}=require('./pilot.cjs');
const fingerprint=bytes=>createHash('sha256').update(bytes).digest('hex');
function eligible(lottery,activation){
  if(lottery?.name!=='test 222'||lottery.price!==10||
     !enabledFor(lottery,activation)||process.env.LOTTERY_CBE_RECEIPT_OCR_ENABLED!=='true')return false;
  try {assertUploadAllowed(lottery);return true;} catch {return false;}
}
function binding(session,name,phone,quantity,amountMinor,reference){
  return fingerprint(JSON.stringify([target,session,name,phone,quantity,amountMinor,reference]));
}
// Extra validation only for the local harness. These reads participate in the
// existing checkout transaction, before any write or payment queue entry.
async function matchesReservation({db,tx,lottery,activation,order,session,digest}){
  if(db.projectId!=='demo-yoas-intake'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||
    !eligible(lottery,activation)||order.lotteryId!==target||order.lotteryName!==lottery.name||
    order.price!==lottery.price||!Number.isInteger(order.quantity)||order.quantity<1||order.quantity>5||
    order.total!==order.quantity*10||!order.receiptExtraction?.ok||order.reference||!session||!digest)return false;
  const reference=order.receiptExtraction.reference;
  const attempts=db.collection('yoasLabAttempts');
  const [file,ref]=await Promise.all([digest,fingerprint('reference:'+reference)]
    .map(key=>tx.get(attempts.doc(key)).then(s=>s.data())));
  return Boolean(file?.owner&&file.owner===ref?.owner&&file.session===session&&
    file.expiresAt.toMillis()>Date.now()&&ref.expiresAt.toMillis()>Date.now()&&
    file.binding===binding(session,order.name,order.phone,order.quantity,order.total*100,reference));
}
module.exports={eligible,binding,matchesReservation,target,fingerprint};
