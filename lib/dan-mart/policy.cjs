'use strict';
const crypto=require('node:crypto');
const {enabledFor,activationRef}=require('../cbe-auto-activation');
const {cutoverMs}=require('../cbe-auto-cutover');
const {evaluateAutoPayment}=require('../cbe-auto-eligibility');
const ID='dan-mart-round-4', PRICE=2500, SIZE=100000;
// Local installer and server supply this independently. Activation, device
// attestation and the lottery document must all bind the same full number.
const configured=process.env.DM4_CBE_ACCOUNT||'';
const ACCOUNT=Object.freeze({bank:'CBE',number:/^\d{9}8013$/.test(configured)?configured:'',holderName:'DAN MART'});
const channels=['telegram','whatsapp','imo','collector'];
const spec=()=>({name:'Dan Mart Round 4',price:PRICE,min:1,max:SIZE,nextTicketNumber:1,
  description:'Staff intake only',adminIds:[],digits:6,approvalMode:'automatic',status:'hidden',publicSubmissions:false,
  allocation:'random_without_replacement',paymentAccounts:[ACCOUNT]});
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const key=(...v)=>sha(JSON.stringify([ID,...v]));
const ft=s=>typeof s==='string' && /^FT[A-Z0-9]{8,30}$/.test(s);
const ref=(db,collection,id)=>db.collection('dm4'+collection).doc(id);
const control=db=>ref(db,'Control',ID);
const fail=(code,statusCode=400)=>{throw Object.assign(Error(code),{statusCode,safeCode:code});};
const insist=(ok,code='forbidden',status=403)=>{if(!ok)fail(code,status);};
const binding=device=>key(ACCOUNT,device.id,device.publicKey,device.routes.collector);
function roster(c){
  const uids=[c?.administrator,...(c?.employees||[])],pcs=c?.devices||[];
  insist(uids.length===9 && new Set(uids).size===9 &&
    uids.every(v=>typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)), 'staff_setup',503);
  insist(pcs.length===5 && new Set(pcs.map(d=>d.id)).size===5 &&
    new Set(pcs.map(d=>d.publicKey)).size===5 && pcs.every(d=>
    /^pc[1-5]$/.test(d.id) && typeof d.publicKey==='string' &&
    d.routes && Object.keys(d.routes).every(k=>channels.includes(k)&&/^[a-f0-9]{64}$/.test(d.routes[k]))),
    'workstation_setup',503);
  for(const channel of channels)insist(pcs.filter(d=>d.routes[channel]).length===1,'channel_owner',503);
  return pcs.find(d=>d.routes.collector);
}
function authorize(c,actor){
  roster(c);
  if(actor.uid){
    insist(c.administrator===actor.uid || c.employees.includes(actor.uid));
    return c.administrator===actor.uid?'administrator':'employee';
  }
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
  const lottery=db.collection('lotteries').doc(ID);
  const [cfg,lot,activation]=await tx.getAll(control(db),lottery,activationRef(db,ID));
  const c=cfg.data(),l=lot.data(),a=l?.paymentAccounts?.[0];
  const role=authorize(c,actor);
  const receiver=roster(c);
  const cutoff=c.startMs;
  insist(ACCOUNT.number && env.DAN_MART_ROUND_4_LIVE==='true' && c.active===true && receiver.enabled===true &&
    c.installationAccepted===true && c.verifiedBinding===binding(receiver) &&
    Number.isSafeInteger(c.verifiedAtMs) && c.verifiedAtMs>0 &&
    Number.isSafeInteger(cutoff) && cutoff>=c.verifiedAtMs && cutoff>=cutoverMs(env) &&
    cutoff<=Date.now() && enabledFor(l,activation.data(),env) &&
    l.publicSubmissions===false && l.price===PRICE && l.min===1 && l.max===SIZE &&
    l.allocation==='random_without_replacement' && Array.isArray(l.paymentAccounts) && l.paymentAccounts.length===1 &&
    a?.bank===ACCOUNT.bank && a?.number===ACCOUNT.number && a?.holderName===ACCOUNT.holderName,
    'inactive_or_receiver_unverified',423);
  return {lottery,l,cutoff,role,receiver};
}
function official(v,row,g,now){
  const result=evaluateAutoPayment({purchase:{status:'pending',total:PRICE,reference:row.reference,createdAt:row.createdAt},
    lottery:g.l,verification:v,duplicate:{claimStatus:'unused'},nowMs:now});
  return !!(result.eligible && v.providerDuplicate===false && v.providerReceiverCheck==='match' &&
    v.strictReceiverMatchRequested===true && v.amount===PRICE && v.receiverName?.trim().toUpperCase()===ACCOUNT.holderName &&
    Date.parse(v.transactionDate)>=g.cutoff && Date.parse(v.transactionDate)<=now);
}
function ledgerState(r,g,now){
  if(!r)return 'absent';
  if(r.conflict || r.deviceBinding!==binding(g.receiver) || !ft(r.reference) ||
     r.cents!==PRICE*100 || r.currency!=='ETB' || r.tail!==ACCOUNT.number.slice(-4) ||
     (r.receiver && r.receiver!==ACCOUNT.number) || (r.holder && r.holder!==ACCOUNT.holderName) ||
     (r.paidMs && (!Number.isSafeInteger(r.paidMs)||r.paidMs<g.cutoff||r.paidMs>now)) ||
     !['pending','receipt','completed'].includes(r.state))return 'conflict';
  return r.state==='completed' && r.receiver===ACCOUNT.number && r.holder===ACCOUNT.holderName &&
    r.paidMs>0 && r.bankReceipt===true ? 'confirmed':'partial';
}
function audit(tx,db,actor,action,id,details={}){
  tx.create(db.collection('dm4Audit').doc(),{lotteryId:ID,action,id,by:actor.uid||actor.device,
    at:require('firebase-admin/firestore').FieldValue.serverTimestamp(),...details});
}
module.exports={ID,PRICE,SIZE,ACCOUNT,channels,spec,sha,key,ft,ref,control,fail,insist,binding,roster,
  authorize,deviceActor,gate,official,ledgerState,audit};
