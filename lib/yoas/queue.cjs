'use strict';
const {createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {seconds,sha,TTL,LIMIT}=require('./settings.cjs');

// Each item and all its encrypted image chunks fit in a single Firestore transaction.
// Scope, message identity, payload version, expiry and chunk index are authenticated.
const CHUNK=500000;
function seal(key,plaintext,context) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(context));
  const bytes=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
}
function open(key,data,context) {
  const d=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(data.subarray(12,28));
  return Buffer.concat([d.update(data.subarray(28)),d.final()]);
}
function mailbox(db,box) {
  return db.collection('yoasDesktopMailboxes').doc(box).collection('yoasDesktopEvents');
}
const piece=(doc,i)=>doc.collection('yoasDesktopChunks').doc(String(i));
const sortKey=at=>String(at).padStart(12,'0');
const context=(ref,row,part)=>JSON.stringify([ref.path,row.version,row.expiresAt.toMillis(),part]);

function queue(db,cfg) {
  function allowed(box) {return [...cfg.chats.values()].includes(box);}
  function target(box,id) {
    if(!allowed(box)||!/^[a-f0-9]{64}$/.test(id)) throw Error('Unknown envelope');
    return mailbox(db,box).doc(id);
  }
  function discard(tx,ref,count) {
    for(let i=0;i<count;i++)tx.delete(piece(ref,i));
  }
  // A tombstone replaces both pending and already acknowledged messages. Its new
  // version prevents an in-flight ACK for a previous photo from erasing the edit.
  async function put(box,id,event,photo) {
    const ref=target(box,id);
    if(photo?.length>LIMIT) throw Error('Image exceeds queue limit');
    const withdrawn=event.kind!=='message';
    const count=photo?Math.ceil(photo.length/CHUNK):0;
    const version=randomBytes(16).toString('hex');
    const expiresAt=new Date((event.date+TTL)*1000);
    const aad=i=>JSON.stringify([ref.path,version,expiresAt.getTime(),i]);
    const manifest={...event,count,digest:photo?sha(photo):null};
    const blob=seal(cfg.key,Buffer.from(JSON.stringify(manifest)),aad('body'));
    const chunks=Array.from({length:count},(_,i)=>seal(cfg.key,photo.subarray(i*CHUNK,(i+1)*CHUNK),aad(i)));
    return db.runTransaction(async tx=>{
      const old=(await tx.get(ref)).data();
      if(old && (!withdrawn || old.withdrawn))return false;
      if(expiresAt.getTime()<=Date.now())return false;
      if(old)discard(tx,ref,old.count);
      const sort=sortKey(event.date)+'-'+id;
      const batch=old?.batch||event.batch;
      tx.set(ref,{version,withdrawn,count,expiresAt,sort,blob,...(batch?{batch}:{})});
      chunks.forEach((data,i)=>tx.set(piece(ref,i),{expiresAt,data}));
      return true;
    });
  }
  async function next() {
    // Only active tester mailboxes are queried. An ACK removes the indexed sort
    // key. The lower bound excludes expired items even before Firestore TTL runs.
    const heads=await Promise.all([...cfg.chats.values()].map(async box=>{
      const query=mailbox(db,box).orderBy('sort').limit(1);
      let page=await query.get();
      // Purge an expired head during active polling, even if native TTL is delayed.
      // Re-check its version in case a concurrent withdrawal replaced it.
      const expired=page.docs[0];
      if(expired && expired.data().expiresAt.toMillis()<=Date.now()){
        await db.runTransaction(async tx=>{
          const row=(await tx.get(expired.ref)).data();
          if(row && row.version===expired.data().version && row.expiresAt.toMillis()<=Date.now()){
            discard(tx,expired.ref,row.count);
            tx.delete(expired.ref);
          }
        });
        page=await query.startAt(sortKey(seconds()-TTL+1)).get();
      }
      return page.empty?null:{box,ref:page.docs[0].ref,row:page.docs[0].data()};
    }));
    const first=heads.filter(Boolean).sort((a,b)=>a.row.sort.localeCompare(b.row.sort))[0];
    if(!first)return null;
    const {box,row,ref}=first;
    if(row.expiresAt.toMillis()<=Date.now())return null;
    const event=JSON.parse(open(cfg.key,row.blob,context(ref,row,'body')));
    return {box,id:ref.id,version:row.version,event};
  }
  async function handle(input) {
    if(input.op==='next')return {item:await next()};
    const {box,id,version,index}=input;
    const ref=target(box,id);
    return db.runTransaction(async tx=>{
      const row=(await tx.get(ref)).data();
      if(!row?.sort || row.version!==version || row.expiresAt.toMillis()<=Date.now())
        return {stale:true};
      if(input.op==='chunk' && Number.isInteger(index)&&index>=0&&index<row.count) {
        const chunk=(await tx.get(piece(ref,index))).data();
        const data=open(cfg.key,chunk.data,context(ref,row,index));
        return {bytes:data.toString('base64')};
      }
      if(input.op!=='ack')throw Error('Unknown operation');
      // An explicitly authorized purchase window keeps its encrypted originals
      // for server-side matching only. Removing sort makes redelivery impossible.
      if(row.batch){
        const {sort,...retained}=row;
        tx.set(ref,retained);
        return {acked:true};
      }
      discard(tx,ref,row.count);
      tx.set(ref,{withdrawn:row.withdrawn,expiresAt:row.expiresAt,count:0});
      return {acked:true};
    });
  }
  return {put,handle,exists:async(box,id)=>(await target(box,id).get()).exists};
}
function readEvent(cfg,doc){
  const row=doc.data();
  return JSON.parse(open(cfg.key,row.blob,context(doc.ref,row,'body')));
}
async function readOriginal(cfg,doc,event){
  const row=doc.data();
  if(!event.count||event.count!==row.count||event.count>5)throw Error('Unsupported receipt size');
  const chunks=await Promise.all(Array.from({length:event.count},async(_,i)=>{
    const chunk=(await piece(doc.ref,i).get()).data();
    return open(cfg.key,chunk.data,context(doc.ref,row,i));
  }));
  const bytes=Buffer.concat(chunks);
  if(sha(bytes)!==event.digest)throw Error('Receipt mismatch');
  return bytes;
}
module.exports={queue,CHUNK,mailbox,readEvent,readOriginal};
