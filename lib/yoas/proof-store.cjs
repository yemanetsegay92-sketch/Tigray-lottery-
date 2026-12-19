'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {BUCKET,TYPES,receiptPath,signToken,FINISH_TTL_MS}=require('../../api/customer/_receipt-upload');
const {target}=require('./pilot.cjs');
const {sha}=require('./settings.cjs');
const collection='yoasPendingProofs';
const lifetime=5*60*1000;
function bucket(){return require('firebase-admin/storage').getStorage().bucket(BUCKET);}
function paths(session,mime,requestId){
  if(!/^[a-f0-9]{32}$/.test(session)||!Object.hasOwn(TYPES,mime)||!/^[a-f0-9]{40}$/.test(requestId))
    throw Error('Invalid pending receipt');
  const ext=TYPES[mime].ext;
  return {incoming:receiptPath(target,session,ext),
    final:'payment-proofs/'+target+'/'+requestId+'-'+session+'.'+ext};
}
function prepare(db,bytes,mime){
  // Mirror the proof-only checkout ID. SHA-256 and the bank reference are
  // independently checked by the server before committing the purchase.
  const md5=createHash('md5').update(bytes).digest('base64');
  const requestId=sha('PROOF:'+md5).slice(0,40);
  const session=randomBytes(16).toString('hex');
  const {incoming,final}=paths(session,mime,requestId);
  const ref=db.collection(collection).doc(session);
  const record={requestId,mime,deadline:new Date(Date.now()+lifetime)};
  const token=signToken({v:1,lotteryId:target,session,mime,path:incoming,exp:Date.now()+FINISH_TTL_MS});
  async function write(){
    await bucket().file(incoming).save(bytes,{
      resumable:false,validation:'crc32c',preconditionOpts:{ifGenerationMatch:0},
      metadata:{contentType:mime,cacheControl:'private, no-store',metadata:{proofsession:session}}
    });
  }
  return {ref,record,token,session,write,final,md5,requestId};
}

// The pending marker is created before upload and deleted atomically with
// checkout. Fence the writer before removing either object, even after a crash.
// A transaction with an unknown outcome must never delete a committed proof.
async function discard(db,ref,force=false){
  const files=await db.runTransaction(async tx=>{
    const record=(await tx.get(ref)).data();
    if(!record||(!force&&record.deadline.toMillis()>Date.now()))return null;
    const names=paths(ref.id,record.mime,record.requestId);
    const order=(await tx.get(db.collection('ticketRequests').doc(record.requestId))).data();
    if(order?.proofPath===names.final)return null;
    tx.update(ref,{discarding:true});
    return names;
  });
  if(!files)return;
  for(const path of [files.incoming,files.final]){
    const file=bucket().file(path);
    try {
      const [m]=await file.getMetadata();
      if(!m.generation||m.metadata?.proofsession!==ref.id)throw Error('Receipt ownership mismatch');
      await file.delete({ifGenerationMatch:m.generation,ignoreNotFound:true});
    }catch(error){if(error.code!==404)throw error;}
  }
  await ref.delete();
}
async function sweep(db){
  const page=await db.collection(collection).where('deadline','<=',new Date()).limit(4).get();
  for(const doc of page.docs)await discard(db,doc.ref);
}
module.exports={prepare,discard,sweep};
