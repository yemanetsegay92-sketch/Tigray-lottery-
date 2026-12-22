'use strict';
// Two parties: production release owner sets a short-lived digest after approval,
// then the assigned client administrator confirms on the verified devices.
const {ID,payment,collectorMatch,stations,sha,control,ref,roster,binding,insist,authorize,audit}=require('./policy.cjs');
const {enabledFor,activationRef}=require('../cbe-auto-activation');
const {telegramEnv}=require('./telegram.cjs');
function armed(env){
 const expires=Number(env.DM4_RELEASE_UNTIL_MS);
 return env.DAN_MART_ROUND_4_LIVE==='true'&&env.DM4_LINK_WINDOW!=='true'&&env.DM4_DRAW_ENABLED!=='true'&&
   /^[a-f0-9]{64}$/.test(env.DM4_RELEASE_SHA256||'')&&Number.isSafeInteger(expires)&&expires>Date.now()&&expires<=Date.now()+3600000;
}
async function launch(db,actor,p,env=process.env,guard){
 return db.runTransaction(async tx=>{
  const [cfg,lot,activation,publicLot,link]=await tx.getAll(control(db),db.doc('dm4Lotteries/'+ID),activationRef(db,ID),
    db.doc('lotteries/'+ID),db.doc('dm4Commission/'+ID));
  const c=cfg.data(),l=lot.data(),now=Date.now();
  if(guard){await guard(tx);insist(p.op==='pause-sales'&&c?.staffOnly)}
  else insist(authorize(c,actor)==='administrator');
  insist(!publicLot.exists&&l?.publicSubmissions===false);
  if(p.op==='pause-sales'){
   insist(c.active===true&&l.status==='active'&&activation.data()?.enabled===true&&p.confirm===ID);
   tx.update(cfg.ref,{active:false,releaseHash:null,lastRelease:c.releaseHash||c.lastRelease||null});tx.update(lot.ref,{status:'hidden'});tx.update(activation.ref,{enabled:false});
   audit(tx,db,actor,'sales_paused',ID);return {active:false};
  }
  insist(p.op==='accept-installation'&&armed(env)&&(!c.managed||c.releaseHash===env.DM4_RELEASE_SHA256)&&typeof p.release==='string'&&/^[0-9a-f]{64}$/.test(p.release)&&
    sha(p.release)===env.DM4_RELEASE_SHA256&&p.confirm===ID&&p.confirmed===true,'release_locked',423);
  const station=roster(c),route=link.data(),account=l.paymentAccounts?.[0];
  const current=payment(c),{account:ACCOUNT,price:PRICE}=current;
  const resume=c.managed&&activation.exists&&activation.data().enabled===false;
  insist((!activation.exists&&c.installationAccepted===false||resume)&&c.active===false&&c.staffOnly===true&&
    (l.paymentRevision??0)===current.revision&&(!c.managed||p.revision===current.revision&&c.lastRelease!==env.DM4_RELEASE_SHA256)&&
    station&&c.devices.every(d=>d.enabled===true)&&['pc2','pc3','pc4'].every(k=>c.workstations?.[k]?.uid)&&
    l.status==='hidden'&&l.price===PRICE&&l.min===1&&l.max===null&&l.expandable&&l.allocation==='random_without_replacement'&&
    l.paymentAccounts.length===1&&account.bank==='CBE'&&ACCOUNT.number&&p.account===ACCOUNT.number&&
    account.number===ACCOUNT.number&&account.holderName===ACCOUNT.holderName&&p.holder===ACCOUNT.holderName,'installation_mismatch',409);
  const tg=telegramEnv(require('./telegram.cjs').routeEnv(env,route));
  insist(route?.pin&&tg?.DM4_CONNECTION_PIN===route.pin&&tg.YOAS_OWNER_ID===route.owner&&tg.YOAS_DEVICE_SHA256===route.digest&&
    env.LOTTERY_CBE_RECEIPT_OCR_ENABLED==='true','messaging_setup',409);
  const sources=await tx.getAll(...Object.values(stations).map(ch=>ref(db,'Sources',ch)));
  insist(sources.every(s=>s.data()?.online===true&&s.data().at.toMillis()>now-120000),'source_offline',409);
  if(c.managed){
   insist(collectorMatch(sources[0].data(),current),'receiver_mismatch',409);
   insist(sources.every(s=>!s.data().backlog)&&(await tx.get(db.collection('dm4Gaps').where('state','==','open').limit(1))).empty,'unresolved_sync',423);
  }
  const act={enabled:true,version:1,account:ACCOUNT.number,holderKey:require('../cbe-auto-eligibility').nameKey(ACCOUNT.holderName)};
  insist(enabledFor({...l,status:'active'},act,env),'provider_not_ready',423);
  const verifiedBinding=binding(station,current);
  if(resume)tx.update(activation.ref,act);else tx.create(activation.ref,act);
  tx.update(cfg.ref,{active:true,installationAccepted:true,verifiedAtMs:now,verifiedBinding,startMs:now});
  tx.update(lot.ref,{status:'active'});
  audit(tx,db,actor,'client_installation_accepted',ID,{verifiedBinding,atMs:now,releaseHash:env.DM4_RELEASE_SHA256});
  return {active:true};
 });
}
module.exports={launch,armed};
