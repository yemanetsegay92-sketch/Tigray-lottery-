'use strict';
const crypto=require('node:crypto');
const {enabledFor,activationRef}=require('../cbe-auto-activation');
const {cutoverMs}=require('../cbe-auto-cutover');
const {evaluateAutoPayment}=require('../cbe-auto-eligibility');
const ID='dan-mart-round-4', PRICE=2500, SIZE=999999;
// Defaults for registers without a manager override. Edited registers use their own versioned snapshot.
const configured=process.env.DM4_CBE_ACCOUNT||'';
const ACCOUNT=Object.freeze({bank:'CBE',number:/^\d{13}$/.test(configured)?configured:'',holderName:'DAN MART'});
const channels=['telegram','whatsapp','imo','collector'];
const spec=()=>({name:'Dan Mart Round 4',price:PRICE,min:1,max:null,expandable:true,nextTicketNumber:1,
  description:'Staff intake only',adminIds:[],digits:6,approvalMode:'automatic',status:'hidden',publicSubmissions:false,
  allocation:'random_without_replacement',paymentAccounts:[ACCOUNT]});
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const key=(...v)=>sha(JSON.stringify([ID,...v]));
const ft=s=>typeof s==='string' && /^FT[A-Z0-9]{8,30}$/.test(s);
const ref=(db,collection,id)=>db.collection('dm4'+collection).doc(id);
const control=db=>ref(db,'Control',ID);
const fail=(code,statusCode=400)=>{throw Object.assign(Error(code),{statusCode,safeCode:code});};
const insist=(ok,code='forbidden',status=403)=>{if(!ok)fail(code,status);};
// Legacy registers retain their exact device binding until the first settings change.
function validated(number,holderName,price,revision){
 insist(typeof number==='string'&&/^\d{13}$/.test(number)&&!/^([0-9])\1+$/.test(number)&&number!=='1000000000000'&&
  typeof holderName==='string'&&holderName.length<=96&&/^[\p{L}\p{M}0-9 .&’'()/-]+$/u.test(holderName)&&
  holderName===holderName.trim().toUpperCase().replace(/ +/g,' ')&&require('../cbe-auto-eligibility').nameKey(holderName)&&
  typeof price==='number'&&price>=1&&price<10000000&&Number.isSafeInteger(Math.round(price*100))&&Math.round(price*100)/100===price&&
  Number.isSafeInteger(revision)&&revision>=0,'invalid_payment_settings',400);
 return {account:{bank:'CBE',number,holderName},price,revision};
}
function payment(c){
 const p=c?.payment;
 if(p===undefined)return {account:ACCOUNT,price:PRICE,revision:0};
 insist(p?.account?.bank==='CBE'&&p.revision>0,'payment_configuration',409);
 return validated(p.account.number,p.account.holderName,p.price,p.revision);
}
const collectorMatch=(source,p)=>source?.accountHash===sha('dm4-cbe|'+p.account.number)&&source.tail===p.account.number.slice(-4);
const binding=(device,p=payment())=>p.revision?key('settings',p,device.id,device.publicKey,device.routes.collector):
 key(p.account,device.id,device.publicKey,device.routes.collector);
const stations={pc1:'collector',pc2:'telegram',pc3:'whatsapp',pc4:'imo'};
function roster(c){
 const pcs=c?.devices||[],users=c?.employees||[],map=c?.assignments||{};
 const ids=[c?.administrator,...users,...(c?.support?[c.support]:[])];
 insist(Array.isArray(c?.employees)&&new Set(ids).size===ids.length&&ids.every(u=>typeof u==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(u))
   &&Object.keys(map).length===users.length&&users.every(u=>Object.hasOwn(map,u)&&channels.slice(0,3).includes(map[u]))
   ,'staff_setup',503);
 if(['danmart','danmart-test'].includes(c.online)&&c.staffOnly===true&&!pcs.length&&!users.length)
   return {id:'pc1',enabled:true,publicKey:c.online,routes:{collector:key('online',c.online)}};
 // Staff sign-in and historical registration do not depend on a running channel relay.
 if(c.staffOnly===true&&c.active===false&&c.installationAccepted===false&&pcs.length===0)return null;
 insist(pcs.length===4&&new Set(pcs.map(p=>p.id)).size===4&&new Set(pcs.map(p=>p.publicKey)).size===4&&
   pcs.every(p=>Object.hasOwn(stations,p.id)&&typeof p.publicKey==='string'&&p.publicKey&&Object.keys(p.routes||{}).length===1&&
    /^[a-f0-9]{64}$/.test(p.routes[stations[p.id]])),'workstation_setup',503);
 return pcs.find(p=>p.id==='pc1');
}
function authorize(c,actor){
  roster(c);
  if(actor.workstation){
    const w=c.workstations?.[actor.workstation];
    insist(w&&w.uid===actor.uid&&w.publicKey===actor.stationKey&&w.name===actor.operator&&
      actor.workstation!=='pc1'&&stations[actor.workstation]===actor.scope,'station_revoked');
    return 'employee';
  }
  if(actor.uid){
    if(c.administrator===actor.uid)return 'administrator';
    insist(c.employees.includes(actor.uid)&&(!actor.scope||actor.scope===c.assignments[actor.uid]));
    return 'employee';
  }
  if(c.online&&actor.device==='pc1'&&actor.channel==='collector'&&c.collectorHash&&actor.collectorHash===c.collectorHash)return 'collector';
  const pc=c.devices.find(p=>p.id===actor.device);
  insist(pc && pc.publicKey===actor.publicKey && pc.routes[actor.channel]===actor.account &&
    channels.includes(actor.channel) && pc.enabled===true);
  return actor.channel;
}
function deviceActor(c,body,now=Date.now()){
  const {device,payload,signature,at}=body;
  const pc=c?.devices?.find(p=>p.id===device);
  insist(pc && Number.isSafeInteger(at) && Math.abs(at-now)<90000 && payload && typeof signature==='string');
  const bytes=Buffer.from(JSON.stringify([ID,device,at,payload]));
  const pub=crypto.createPublicKey({key:Buffer.from(pc.publicKey,'base64'),format:'der',type:'spki'});
  insist(pub.asymmetricKeyType==='ed25519' && crypto.verify(null,bytes,pub,Buffer.from(signature,'base64')));
  const actor={device,publicKey:pc.publicKey,channel:payload.channel,account:payload.account};
  authorize(c,actor);
  return actor;
}
async function gate(tx,db,actor,env){
  const lottery=db.collection('dm4Lotteries').doc(ID);
  const [cfg,lot,activation]=await tx.getAll(control(db),lottery,activationRef(db,ID));
  const c=cfg.data(),l=lot.data(),a=l?.paymentAccounts?.[0];
  const role=authorize(c,actor);
  const receiver=roster(c);
  const cutoff=c.startMs,settings=payment(c),{account:ACCOUNT,price:PRICE}=settings;
  insist(receiver && ACCOUNT.number && (db.online?c.online===db.online&&require('./online.cjs').released(db,env):env.DAN_MART_ROUND_4_LIVE==='true') && c.active===true && receiver.enabled===true &&
    c.installationAccepted===true && c.verifiedBinding===binding(receiver,settings) &&
    Number.isSafeInteger(c.verifiedAtMs) && c.verifiedAtMs>0 &&
    Number.isSafeInteger(cutoff) && cutoff>=c.verifiedAtMs && cutoff>=cutoverMs(env) &&
    cutoff<=Date.now() && enabledFor(l,activation.data(),env) &&
    l.publicSubmissions===false && (l.paymentRevision??0)===settings.revision && l.price===PRICE && l.min===1 && (l.max===null&&l.expandable===true||l.max===100000) &&
    l.allocation==='random_without_replacement' && Array.isArray(l.paymentAccounts) && l.paymentAccounts.length===1 &&
    a?.bank===ACCOUNT.bank && a?.number===ACCOUNT.number && a?.holderName===ACCOUNT.holderName,
    'inactive_or_receiver_unverified',423);
  return {lottery,l,cutoff,role,receiver,settings,managed:c.managed===true};
}
function official(v,row,g,now){
  const {account:ACCOUNT,price:PRICE}=g.settings||payment();
  const result=evaluateAutoPayment({purchase:{status:'pending',total:PRICE,reference:row.reference,createdAt:row.createdAt},
    lottery:g.l,verification:v,duplicate:{claimStatus:'unused'},nowMs:now});
  return !!(result.eligible && v.providerDuplicate===false && v.providerReceiverCheck==='match' &&
    v.strictReceiverMatchRequested===true && v.amount===PRICE && v.receiverName?.trim().toUpperCase()===ACCOUNT.holderName &&
    Date.parse(v.transactionDate)>=g.cutoff && Date.parse(v.transactionDate)<=now);
}
function ledgerState(r,g,now){
  const {account:ACCOUNT,price:PRICE}=g.settings||payment();
  if(!r)return 'absent';
  if(r.conflict || r.deviceBinding!==binding(g.receiver,g.settings) || !(ft(r.reference)||r.internalReference&&r.reference===r.internalReference&&!r.receiverReference&&require('./internal-credit.cjs').internal(r.reference)) ||
     r.cents!==Math.round(PRICE*100) || r.currency!=='ETB' || r.tail!==ACCOUNT.number.slice(-4) ||
     (r.receiver && r.receiver!==ACCOUNT.number) || (r.holder && r.holder!==ACCOUNT.holderName) ||
     (r.paidMs && (!Number.isSafeInteger(r.paidMs)||r.paidMs<g.cutoff||r.paidMs>now)) ||
     !['pending','receipt','completed'].includes(r.state))return 'conflict';
  return ft(r.reference) && r.state==='completed' && r.receiver===ACCOUNT.number && r.holder===ACCOUNT.holderName &&
    r.paidMs>0 && r.bankReceipt===true ? 'confirmed':'partial';
}
function audit(tx,db,actor,action,id,details={}){
  const ch=actor.scope||actor.channel;
  if(!action.startsWith('access_'))for(const id of ch&&ch!=='collector'?[ch,'admin']:ch==='collector'?['admin']:['admin','telegram','whatsapp','imo'])
    tx.set(ref(db,'Signals',id),{revision:crypto.randomUUID()});
  tx.create(db.collection('dm4Audit').doc(Date.now()+'_'+crypto.randomUUID()),{lotteryId:db.online||ID,action,id,by:actor.uid||actor.device,
    participants:[...new Set([actor.uid,details.employee].filter(Boolean))],
    ...(actor.workstation?{workstation:actor.workstation,operator:actor.operator}:{}),at:require('firebase-admin/firestore').FieldValue.serverTimestamp(),...details});
}
module.exports={payment,validated,collectorMatch,stations,ID,PRICE,SIZE,ACCOUNT,channels,spec,sha,key,ft,ref,control,fail,insist,binding,roster,
  authorize,deviceActor,gate,official,ledgerState,audit};
