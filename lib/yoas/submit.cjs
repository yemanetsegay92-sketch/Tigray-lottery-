'use strict';
const {action,pilot,target}=require('./pilot.cjs');
const {source,check}=require('./submission-source.cjs');
const {readOriginal}=require('./queue.cjs');
const {extractOriginal}=require('./receipt.cjs');
const {eligible}=require('./checkout-policy.cjs');
const {prepare,discard}=require('./proof-store.cjs');
const {enforcePublicPurchaseLimit}=require('../public-purchase-guard');

const review=reason=>({status:'review',reason});
function validated(body){
  return body.action===action&&Object.keys(body).length===2&&Array.isArray(body.ids)&&
    body.ids.length>=1&&body.ids.length<=20&&new Set(body.ids).size===body.ids.length&&
    body.ids.every(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id));
}
function result(record,owner){
  if(record.owner!==owner)return review('duplicate_receipt');
  if(record.state!=='submitted')return review('uncertain_submission');
  return {status:'submitted',quantity:record.quantity,amountMinor:record.quantity*1000};
}
function lock(db,p,kind,value){
  // Reuse the existing TTL collection group, outside the intake mailbox.
  return db.collection('yoasPurchaseLedger').doc(target).collection('yoasDesktopEvents')
    .doc(p.cfg.label('purchase',target,kind,value));
}
async function processOrder(req,db,p,ids,checkout){
  const input=await source(db,p,ids);
  const {image,owner,expiresAt,name,phone}=input;
  const fileLock=lock(db,p,'file',image.event.digest);
  const prior=(await fileLock.get()).data();
  if(prior)return result(prior,owner);
  if(image.event.count>5)return review('receipt_format_or_size');
  const bytes=await readOriginal(p.cfg,image.doc,image.event);
  const parsed=await extractOriginal(bytes,10);
  if(parsed.review)return {...review(parsed.review),amountMinor:parsed.amountMinor??null};
  const {quantity,digest,mime,reference,extraction}=parsed;
  const bankLock=lock(db,p,'transfer',reference);
  const proof=prepare(db,bytes,mime);
  const record={state:'reserved',owner,expiresAt,session:proof.session};
  const reservation=await db.runTransaction(async tx=>{
    const [current,file,bank,order]=await Promise.all([source(db,p,ids,tx),tx.get(fileLock),
      tx.get(bankLock),tx.get(db.collection('ticketRequests').doc(proof.requestId))]);
    check(current.owner===owner);
    if(file.exists)return result(file.data(),owner);
    if(bank.exists||order.exists)return review('duplicate_receipt');
    tx.create(fileLock,record);
    tx.create(bankLock,record);
    tx.create(proof.ref,proof.record);
    return null;
  });
  if(reservation)return reservation;

  // This closure never crosses the HTTP boundary. The public checkout does
  // not accept a bridge flag, a device-selected quantity or a callback.
  async function commit({tx,lottery,activation,requestId,order}){
    const active=pilot();
    check(active?.batch===p.batch&&active.cfg.authorize(req.headers.authorization),'pilot_disabled');
    const [current,file,bank,pending]=await Promise.all([source(db,p,ids,tx),tx.get(fileLock),
      tx.get(bankLock),tx.get(proof.ref)]);
    check(current.owner===owner&&current.expiresAt.getTime()>Date.now()&&
      [file.data(),bank.data()].every(x=>x?.state==='reserved'&&x.owner===owner&&x.session===proof.session)&&
      pending.exists&&!pending.data().discarding&&pending.data().deadline.toMillis()>Date.now());
    check(eligible(lottery,activation)&&requestId===proof.requestId&&order.lotteryId===target&&
      order.lotteryName==='test 222'&&order.price===10&&order.quantity===quantity&&
      order.total*100===parsed.amountMinor&&order.name===current.name&&order.phone===current.phone&&
      !order.reference&&order.proofMd5===proof.md5&&order.proofPath===proof.final&&
      order.proofBytes===bytes.length&&order.receiptExtraction?.reference===reference);
    tx.update(fileLock,{state:'submitted',quantity});
    tx.update(bankLock,{state:'submitted'});
    tx.delete(proof.ref);
  }
  try{
    await proof.write();
    return await checkout({commit,digest,extraction,body:{lotteryId:target,name,phone,quantity,
      proofUploadToken:proof.token,paymentProofOriginalBytes:bytes.length}});
  }catch(error){
    // A lost commit response can still mean success. Cleanup is conditional
    // on the reservation remaining uncommitted. Never repeat an uncertain POST.
    const status=result((await fileLock.get()).data(),owner);
    if(status.status==='submitted')return status;
    await discard(db,proof.ref,true).catch(()=>{}); // pending marker permits later cleanup
    return review(error.yoasReview||(error.message==='DUPLICATE_REFERENCE'?'duplicate_receipt':'uncertain_submission'));
  }
}
async function submit(req,res,body,adminDb,checkout){
  res.setHeader('Cache-Control','private, no-store');
  const fail=code=>res.status(code).json({ok:false});
  try{
    const p=pilot();
    if(!p)return fail(404);
    if(req.headers.origin||!p.cfg.authorize(req.headers.authorization))return fail(401);
    if(req.headers['content-type']!=='application/json'||!validated(body))return fail(400);
    await enforcePublicPurchaseLimit(req,'upload',adminDb);
    const outcome=await processOrder(req,adminDb(),p,body.ids,checkout);
    return res.status(200).json(outcome);
  }catch(error){
    if(error.yoasReview)return res.status(200).json(review(error.yoasReview));
    return fail(error.statusCode===429?429:503);
  }
}
module.exports={submit};
