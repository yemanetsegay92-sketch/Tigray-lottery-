'use strict';
const crypto=require('node:crypto');
const {ID,control,stations,insist,authorize,audit,ref,sha}=require('./policy.cjs');
const slots=['pc2','pc3','pc4'];
const methods=['list','status','draft','manual','complete','correct','gap'];
const management=['workstations','issue-code','deactivate'];
const hash=code=>sha(ID+'|pair|'+code);
async function manage(db,actor,p,guard){
 return db.runTransaction(async tx=>{
  const doc=control(db),c=(await tx.get(doc)).data();
  if(guard){await guard(tx);insist(c?.staffOnly&&c.administrator&&c.tenantId===actor.tenant)}
  else insist(authorize(c,actor)==='administrator'&&management.includes(p.op));
  const workstations={...c.workstations},pairing={...c.pairing},now=Date.now();
  const slot=p.slot;
  if(p.op==='workstations')return {stations:slots.map(id=>({id,channel:stations[id],operator:workstations[id]?.name||'',
    since:workstations[id]?.since||0,pending:pairing[id]?.until>now?pairing[id].until:0}))};
  insist(typeof slot==='string'&&slots.includes(slot));
  const before=workstations[slot]?.name||'';
  let result={};
  if(p.op==='issue-code'){
   insist(typeof p.name==='string'&&/^[\p{L}][\p{L}\p{M} .’'-]{0,79}$/u.test(p.name.trim()),'operator_name_required',400);
   const code=crypto.randomBytes(16).toString('hex').toUpperCase();
   const until=now+600000;
   pairing[slot]={hash:hash(code),name:p.name.trim(),until,issuer:c.administrator,...(guard?{manager:actor.uid}:{})};
   result={code,until};
  }else{
   if(p.op!=='revoke-code')delete workstations[slot];delete pairing[slot];
  }
  tx.update(doc,{workstations,pairing});
  audit(tx,db,actor,'access_'+p.op,slot,{workstation:slot,operator:pairing[slot]?.name||before,before,channel:stations[slot]});
  return result;
 });
}
function validate(body,scope=ID){
 const {publicKey,nonce,at,signature,payload}=body;
 insist(typeof publicKey==='string'&&/^[A-Za-z0-9+/]{122}==$/.test(publicKey)&&
  typeof signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(signature)&&
  typeof nonce==='string'&&/^[a-f0-9-]{36}$/.test(nonce)&&Number.isSafeInteger(at)&&Math.abs(Date.now()-at)<90000,'station_signature');
 let valid=false;
 try{
  const k=crypto.createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'});
  valid=k.asymmetricKeyDetails?.namedCurve==='prime256v1'&&k.export({format:'der',type:'spki'}).toString('base64')===publicKey&&
    crypto.verify('sha256',Buffer.from(JSON.stringify([scope,'operator-v1',publicKey,nonce,at,payload])),{key:k,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64'));
 }catch{}
 insist(valid,'station_signature');
}
async function authenticate(db,body){
 validate(body,db.online||ID);
 const {payload:p,publicKey,nonce,at}=body,doc=control(db);
 return db.runTransaction(async tx=>{
  const c=(await tx.get(doc)).data(),now=Date.now();
  insist(c&&Math.abs(now-at)<90000,'station_signature');
  const ws={...c.workstations},pair={...c.pairing};
  let slot=slots.find(s=>ws[s]?.publicKey===publicKey);
  if(p.op==='pair'){
   insist(!slot&&typeof p.code==='string'&&/^[0-9A-F]{32}$/.test(p.code),'invalid_pairing');
   slot=slots.find(s=>pair[s]?.until>now&&pair[s].hash===hash(p.code));
   insist(slot,'invalid_pairing');
   const {issuer,name}=pair[slot];
   insist(issuer===c.administrator,'invalid_pairing');
   if(pair[slot].manager)insist((await tx.get(db.collection('users').doc(pair[slot].manager))).data()?.role==='generalAdmin');
   const prior=ws[slot]?.name||'';
   ws[slot]={name,publicKey,since:now,uid:'station_'+crypto.randomUUID()};
   delete pair[slot];
   tx.update(doc,{workstations:ws,pairing:pair});
   audit(tx,db,{uid:c.pairing[slot].manager||issuer},prior?'workstation_replaced':'workstation_activated',slot,
    {workstation:slot,operator:name,channel:stations[slot],before:prior,assignment:ws[slot].uid});
   return {paired:true};
  }
  insist(slot,'station_revoked');
  const s=ws[slot],actor={uid:s.uid,workstation:slot,operator:s.name,scope:stations[slot],stationKey:publicKey};
  authorize(c,actor);
  insist(methods.includes(p.op),'station_operation');
  const cache=ref(db,'StationRequests',slot);
  const recent=((await tx.get(cache)).data()?.recent||[]).filter(r=>r.until>now);
  insist(recent.length<300&&!recent.some(r=>r.nonce===nonce),'station_replay',409);
  tx.set(cache,{seen:now,uid:s.uid,recent:[...recent,{nonce,until:at+90000}]});
  return actor;
 });
}
module.exports={authenticate,management,manage,methods};
