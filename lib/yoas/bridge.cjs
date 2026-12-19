'use strict';
// Milestone 4 is executable only in the isolated demo harness. There is no
// production transport, switch, bot permission or approval callback here.
const {createHash}=require('node:crypto');
const {summarize,now,TTL}=require('../../tools/yoas-desktop/app/inbox.cjs');
const {activationRef}=require('../cbe-auto-activation');
const {eligible,binding}=require('./checkout-policy.cjs');
const {target,extractOriginal,fingerprint}=require('./receipt.cjs');

function assertLab(db,origin){
  if(process.env.YOAS_BRIDGE_LAB!=='true' ||
     process.env.GCLOUD_PROJECT!=='demo-yoas-intake' ||
     process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080' ||
     db?.projectId!=='demo-yoas-intake'||!/^http:\/\/127\.0\.0\.1:[1-9]\d{1,4}$/.test(origin)||
     new URL(origin).origin!==origin)throw Error('Local bridge emulator required');
}
const review=reason=>({status:'review',reason});
function createBridge({db,origin,transport=fetch}){
  assertLab(db,origin);
  const lottery=db.collection('lotteries').doc(target);
  const activation=activationRef(db,target);
  const ledger=db.collection('yoasLabAttempts');
  async function readTarget(tx){
    const [a,b]=await Promise.all([lottery,activation].map(ref=>tx?tx.get(ref):ref.get()));
    return eligible(a.data(),b.data())?a.data():null;
  }
  async function post(input,signal){
    assertLab(db,origin);
    const response=await transport(origin+'/api/customer/create-request',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
      signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),redirect:'error'
    });
    if(!response.ok)return {failed:true,code:response.status};
    const data=await response.json();
    if(data.ok!==true)throw Error('Unexpected checkout response');
    return data;
  }
  async function submit(row,view,signal,current,pending){
    const source=row.parts.find(part=>part.image);
    if(!source?.image.original)return review('original_missing');
    const bytes=Buffer.from(source.image.original,'base64');
    const config=await readTarget();
    if(!config)return review('lottery_unavailable');
    const extraction=await extractOriginal(bytes,config.price);
    if(extraction.review)return {...review(extraction.review),amountMinor:extraction.amountMinor??null};
    const {digest,quantity,mime,amountMinor,reference}=extraction;
    const result={quantity,amountMinor};
    const owner=fingerprint(JSON.stringify([target,row.scope,source.mid]));
    // Separate content and reference locks cover a different compression or
    // Telegram message ID for the same bank transfer. Locks contain no raw identity.
    const attempt=ledger.doc(digest);
    const refLock=ledger.doc(fingerprint('reference:'+reference));
    // This matches the existing proof-only checkout identifier when GCS returns
    // md5Hash. The signed upload session must match as well before recovery.
    const md5=createHash('md5').update(bytes).digest('base64');
    const expected=fingerprint('PROOF:'+md5).slice(0,40);
    const request=db.collection('ticketRequests').doc(expected);
    const name=view.names[0],phone=view.phones[0];
    const recover=async old=>{
      if(old.owner!==owner)return review('duplicate_receipt');
      const doc=(await request.get()).data();
      if(doc?.lotteryId!==target||doc.name!==name||doc.phone!==phone||
         doc.price!==10||doc.quantity!==quantity||doc.total*100!==amountMinor||
         doc.proofMd5!==md5||!doc.proofPath?.includes('/'+expected+'-'+old.session+'.'))
        return review('uncertain_submission');
      return {...result,status:'submitted',requestId:expected};
    };
    const prior=(await attempt.get()).data();
    if(prior)return recover(prior);
    if((await refLock.get()).exists)return review('duplicate_receipt');
    if(!current()||await pending()||!current())return null;
    const policy=await post({action:'authorize-receipt-upload',lotteryId:target,mime,bytes:bytes.length},signal);
    if(policy.failed)return review('upload_rejected');
    const session=policy.fields?.['x-goog-meta-proofsession'];
    if(policy.uploadUrl!==origin+'/private-upload'||!/^[a-f0-9]{32}$/.test(session)||
      !policy.fields.key?.startsWith('payment-proof-incoming/'+target+'/'+session+'.')||
      policy.fields['Content-Type']!==mime||!policy.proofUploadToken)return review('upload_rejected');
    const form=new FormData();
    for(const [key,value] of Object.entries(policy.fields))form.append(key,value);
    form.append('file',new Blob([bytes],{type:mime}),'receipt');
    assertLab(db,origin);
    if(!current())return null;
    const upload=await transport(policy.uploadUrl,{method:'POST',body:form,redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
    if(upload.status!==204)return review('upload_rejected');
    if(!current()||await pending()||!current())return null;
    // The final submission is at most once. A process death after reservation
    // leaves a recoverable attempt, never an invitation to resubmit blindly.
    const reservation=await db.runTransaction(async tx=>{
      const [old,lock,existing,active]=await Promise.all([
        tx.get(attempt),tx.get(refLock),tx.get(request),readTarget(tx)
      ]);
      if(old.exists)return {prior:old.data()};
      if(lock.exists||existing.exists)return review('duplicate_receipt');
      if(!active||!current())return review('lottery_unavailable');
      const expiresAt=new Date((row.first+TTL)*1000);
      tx.create(attempt,{owner,session,expiresAt,binding:binding(session,name,phone,quantity,amountMinor,reference)});
      tx.create(refLock,{owner,expiresAt});
      return {reserved:true};
    });
    if(reservation.prior)return recover(reservation.prior);
    if(!reservation.reserved)return reservation;
    if(!current()||await pending()||!current())return review('uncertain_submission');
    let response;
    try {
      response=await post({lotteryId:target,name,phone,quantity,proofUploadToken:policy.proofUploadToken,
        paymentProofOriginalBytes:bytes.length},signal);
    }catch{return recover({owner,session});}
    if(response.code===412)return review('checkout_changed');
    if(response.code===409)return review('duplicate_receipt');
    if(!response.created||response.requestId!==expected||response.total*100!==amountMinor)
      return recover({owner,session});
    return {...result,status:'submitted',requestId:expected};
  }
  async function drain(store,signal,pending){
    assertLab(db,origin);
    if(typeof pending!=='function')throw Error('Pending delivery check required');
    for(const row of [...store.data.rows]){
      signal.throwIfAborted();
      const view=summarize(row);
      if(view.state!=='matched'||row.bridge||row.first<=now()-TTL)continue;
      const current=()=>!signal.aborted&&!store.failed&&store.data.running&&
        store.data.rows.includes(row)&&row.version===view.version&&row.first>now()-TTL;
      if(!current())continue;
      let outcome;
      try {outcome=await submit(row,view,signal,current,pending);}
      catch {outcome=review('bridge_error');}
      if(!outcome||!current())continue;
      store.commit(()=>{
        row.bridge=outcome;
        if(outcome.status==='review')row.flags.push(outcome.reason);
        row.version++;
      });
    }
  }
  return {drain};
}
module.exports={createBridge,assertLab,eligible};
