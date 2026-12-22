'use strict';
// Cloud Shell installer. No payment or launch switches. Retain the existing private register.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ID,payment,stations,sha,control,roster,audit,insist,key}=require('../../lib/dan-mart/policy.cjs');
const {staffTenant}=require('../../lib/dan-mart/auth.cjs');
const linkRef=db=>db.doc('dm4Commission/'+ID);
function station(id,{publicKey,extension}){
  const ch=stations[id];
  const k=crypto.createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
  insist(k.asymmetricKeyType==='ed25519'&&k.export({type:'spki',format:'der'}).toString('base64')===publicKey,'bad_station_key');
  insist(ch==='telegram'?extension==='':/^[a-p]{32}$/.test(extension),'wrong_extension');
  return {id,publicKey,routes:{[ch]:key('office',id,publicKey)},enabled:true,extensions:extension?{[ch]:extension}:{}};
}
function keys(input){
 const devices=Object.keys(stations).map(id=>station(id,input[id]));
 insist(/^[a-f0-9]{64}$/.test(input.pc2.digest),'bad_telegram_digest');
 return devices;
}
async function stage(db,by,input,guard){
 const devices=keys(input),tenantId=await staffTenant(db);
 return db.runTransaction(async tx=>{
  if(guard)await guard(tx);
  const [ctl,lot,pub,act,link]=await tx.getAll(control(db),db.doc('dm4Lotteries/'+ID),db.doc('lotteries/'+ID),db.doc('autoApprovalActivations/'+ID),linkRef(db));
  const c=ctl.data(),l=lot.data(),a=l?.paymentAccounts?.[0];
  const {account:ACCOUNT}=payment(c);
  insist(c?.staffOnly&&c.tenantId===tenantId&&!c.active&&!c.installationAccepted&&!act.exists&&!pub.exists&&
    l?.status==='hidden'&&l.publicSubmissions===false&&a?.number===ACCOUNT.number&&ACCOUNT.number&&a.holderName===ACCOUNT.holderName&&a.bank==='CBE','unsafe_register');
  roster({...c,devices});
  insist(['pc2','pc3','pc4'].every(id=>c.workstations?.[id]?.uid),'pair_operator_dashboards_first');
  if(c.devices.length){
    insist(link.data()?.digest===input.pc2.digest&&devices.every(d=>{
      const v=c.devices.find(p=>p.id===d.id),ch=stations[d.id];
      return v?.publicKey===d.publicKey&&v.routes[ch]===d.routes[ch]&&v.extensions?.[ch]===d.extensions[ch]&&v.enabled;
    }),'station_change_requires_review');
    return devices;
  }
  insist(!link.exists,'registration_conflict');
  tx.create(linkRef(db),{digest:input.pc2.digest,by,at:new Date()});
  tx.update(ctl.ref,{devices});
  audit(tx,db,{uid:by},'office_stations_sales_locked',ID,{keys:devices.map(d=>sha(d.publicKey))});
  return devices;
 });
}
async function challenge(db,by,guard){
 const code=crypto.randomBytes(16).toString('hex');
 await db.runTransaction(async tx=>{
  if(guard)await guard(tx);
  const [ctl,link]=await tx.getAll(control(db),linkRef(db));
  insist(link.exists&&!link.data().pin&&ctl.data()?.active===false&&ctl.data().devices.length===4,'check_stations_or_existing_link');
  tx.update(link.ref,{challenge:sha(code),until:Date.now()+600000});
  audit(tx,db,{uid:by},'telegram_pair_requested',ID);
 });
 return '/dm4link '+code;
}
async function office(db,by,mode,ask){
 if(mode==='STATIONS'){
  const input={};
  for(const [id,ch] of Object.entries(stations)){
   const publicKey=ask(id+' '+ch+' station PUBLIC key').trim();
   const extension=ch==='telegram'?'':ask('Chrome ID for '+(ch==='collector'?'collector':'reader')+' (not Operator)').trim();
   input[id]={publicKey,extension};
   if(ch==='telegram')input[id].digest=ask('Telegram-enroll SHA-256 digest').trim();
  }
  keys(input);
  insist(ask('Only after checking the four client devices and collector account, type STAGE')==='STAGE','cancelled');
  const records=await stage(db,by,input);
  const dir=fs.mkdtempSync(path.join(os.homedir(),'dm4-config-'));
  for(const d of records)fs.writeFileSync(path.join(dir,d.id+'.json'),JSON.stringify({...d,lotteryId:ID,authorized:true}),{mode:0o600,flag:'wx'});
  console.log('Download pc1.json through pc4.json from',dir,'Sales OFF. Do not collect orders yet.');
 }else if(mode==='TELEGRAM'){
  console.log('Expires in 10 minutes. Use only the supervised private inbound client test chat. No payments.');
  console.log(await challenge(db,by));
 }else{
  const link=(await linkRef(db).get()).data();
  insist(link?.pin&&link?.owner,'telegram_pending');
  console.log('Private installer values. Verify the connection on the client phone before use.');
  console.log('DM4_TELEGRAM_OWNER_ID',link.owner,'\nDM4_TELEGRAM_CONNECTION_SHA256',link.pin,'\nDM4_TELEGRAM_DEVICE_SHA256',link.digest);
 }
}
module.exports={station,stage,challenge,office};
