'use strict';
const crypto=require('node:crypto');
const {ID,control,ref,insist,validated,binding,roster,sha,key,authorize,audit,collectorMatch,spec}=require('./policy.cjs');
const {configuredCbe,globallyEnabled,activationRef}=require('../cbe-auto-activation');
const {verifyStaff,staffTenant}=require('./auth.cjs');
const paired=require('./workstations.cjs');
const {dispatch}=require('./api.cjs');
const names={'danmart-test':'Dan Mart Test',danmart:'Dan Mart Final'};
const template='Congratulations!\nYour Dan Mart Round 4 lottery purchase has been confirmed.\n\nName: {name}\nPhone: {phone}\nTicket Number: {ticket}\nAmount: {amount} ETB\n\nThank you for participating. Good luck!';
function scoped(root,id){
 insist(typeof id==='string'&&Object.hasOwn(names,id),'unknown_lottery',400);
 const space=root.collection('danMartPrivate').doc(id);
 // Keep existing global payment claims and public request duplicate checks at root.
 return {online:id,collection:n=>n.startsWith('dm4')||n==='autoApprovalActivations'?space.collection(n):root.collection(n),
  getAll:root.getAll.bind(root),runTransaction:root.runTransaction.bind(root)};
}
const released=(db,env)=>env[db.online==='danmart-test'?'DANMART_TEST_LIVE':'DANMART_FINAL_LIVE']==='true';
const drawn=(db,env)=>env[db.online==='danmart-test'?'DANMART_TEST_DRAW':'DANMART_FINAL_DRAW']==='true';
async function manage(root,base,caller,id,p,env=process.env){
 const db=scoped(root,id),tenant=await staffTenant(root);
 await require('../admin-auth').requireAdminIsolation(root);
 insist(caller?.firebase?.sign_in_second_factor==='totp'&&caller.firebase.tenant&&caller.firebase.tenant!==tenant);
 let user;
 if(p.op==='save'&&p.self===true){
  insist(id==='danmart-test'&&caller.email_verified&&caller.email);user={uid:'gm_'+sha(caller.uid),email:caller.email};
 }else if(p.op==='save'){
  insist(typeof p.email==='string'&&p.email.length<=254);
  try{user=await base.tenantManager().authForTenant(tenant).getUserByEmail(p.email.trim())}catch{}
  insist(user?.emailVerified&&!user.disabled&&user.tenantId===tenant,'verified_staff_email_required',409);
 }
 return db.runTransaction(async tx=>{
  const doc=control(db),lot=ref(db,'Lotteries',ID),act=activationRef(db,ID);
  const [who,policy,staff,snap,l,second]=await tx.getAll(root.collection('users').doc(caller.uid),
   root.doc('securityConfiguration/adminAuth'),root.doc('securityConfiguration/dm4Auth'),doc,lot,
   control(scoped(root,id==='danmart'?'danmart-test':'danmart')));
  insist(who.data()?.role==='generalAdmin'&&policy.data()?.tenantId===caller.firebase.tenant&&
    policy.data()?.publicAdminRecoveryBlocked===true&&staff.data()?.tenantId===tenant);
  const c=snap.data(),revision=c?.payment.revision||0;
  const ready=released(db,env)&&globallyEnabled(env)&&env.LOTTERY_CBE_RECEIPT_OCR_ENABLED==='true';
  if(p.op==='settings')return {revision,ready,active:!!c?.active,canClose:drawn(db,env),self:!!c?.manager,email:c?.email||'',price:c?.payment.price??(id==='danmart'?2500:10),
   holder:c?.payment.account.holderName||'',number:c?.payment.account.number||'',closed:['closed','drawn'].includes(l.data()?.status)};
  insist(revision===p.revision&&(!c||c.online===id)&&!['closed','drawn'].includes(l.data()?.status),'refresh_settings',409);
  if(p.op==='save'){
   insist(!c?.active&&!l.data()?.drawnAt,'pause_first',409);
   const payment=validated(p.number,p.holder,p.price,revision+1);
   insist(second.data()?.payment.account.number!==p.number,'separate_accounts_required',409);
   const changed=c?.administrator!==user.uid;
   tx.set(doc,{online:id,configuredMs:Date.now(),staffOnly:true,managed:true,tenantId:tenant,administrator:user.uid,manager:p.self===true,email:user.email,payment,
    employees:[],assignments:{},devices:[],workstations:changed?{}:c.workstations||{},pairing:{},active:false,installationAccepted:false,
    template:c?.template||template});
   tx.set(lot,{...(l.data()||spec()),name:names[id],price:p.price,paymentRevision:payment.revision,paymentAccounts:[payment.account],status:'hidden'});
   tx.set(act,{enabled:false});
  }else if(p.op==='start'){
   insist(ready&&c&&!c.active&&p.confirm===id&&p.number===c.payment.account.number&&p.verified===true&&
    l.data()?.paymentRevision===revision,'locked_or_unverified',423);
   const now=Date.now();
   tx.update(doc,{active:true,installationAccepted:true,lastVerifiedMs:now,verifiedAtMs:c.verifiedAtMs||now,startMs:c.startMs||now,verifiedBinding:binding(roster(c),c.payment)});
   tx.update(lot,{status:'active'});
   tx.set(act,{version:1,enabled:true,...configuredCbe(l.data())});
  }else{
   insist(c&&(p.op==='pause'||p.op==='close'&&!c.active&&drawn(db,env)&&p.confirm===id));
   tx.update(doc,{active:false});tx.update(lot,{status:p.op==='close'?'closed':'hidden'});tx.set(act,{enabled:false});
  }
  audit(tx,db,{uid:caller.uid},'online_'+p.op,id,{revision,administrator:user?.uid||c?.administrator,tail:(p.op==='save'?p.number:c.payment.account.number).slice(-4)});
  return {};
 });
}
function count(tx,db,date,uid,operator,channel,price){
 const inc=require('firebase-admin/firestore').FieldValue.increment;
 tx.set(ref(db,'Daily',key(date,uid,channel)),{date,uid,operator:operator||uid,channel,tickets:inc(1),cents:inc(Math.round(price*100))},{merge:true});
}
async function confirmation(db,actor,p){
 return db.runTransaction(async tx=>{
  const cfg=(await tx.get(control(db))).data(),role=authorize(cfg,actor);
  let id=p.id;
  if(p.ticket){
   insist(role==='administrator'&&typeof p.ticket==='string'&&/^\d{1,128}$/.test(p.ticket));
   id=(await tx.get(require('./draw.cjs').ticketRef(db,p.ticket))).data()?.requestId;
  }
  insist(typeof id==='string'&&/^dm4_[a-f0-9]{64}$/.test(id),'ticket_not_found',404);
  const [sale,order]=await tx.getAll(ref(db,'Sales',id),ref(db,'Orders',id));
  const v=sale.data(),r=order.data();
  insist(v?.lotteryId===db.online&&v.status==='approved'&&(!actor.scope||v.source===actor.scope)&&
   (v.source==='historical'||r?.state==='approved'&&!r.alert&&r.ticket===v.ticketLabels[0]),'review_before_reply',409);
  const fields={name:v.name,phone:v.phone,ticket:v.ticketLabels[0],amount:v.price};
  audit(tx,db,actor,'access_ticket_draft',id);
  return {...fields,channel:v.source,state:'approved',draft:cfg.template.replace(/\{(name|phone|ticket|amount)\}/g,(_,k)=>fields[k])};
 });
}
async function admin(db,actor,p){
 return db.runTransaction(async tx=>{
  const doc=control(db),cfg=(await tx.get(doc)).data();
  insist(authorize(cfg,actor)==='administrator');
  if(p.op==='preferences')return {template:cfg.template,tail:cfg.payment.account.number.slice(-4),paired:!!cfg.collectorHash};
  let result={};
  if(p.op==='daily'){
   insist(/^\d{4}-\d\d-\d\d$/.test(p.date));
   result.rows=(await tx.get(db.collection('dm4Daily').where('date','==',p.date))).docs.map(d=>d.data());
  }else if(p.op==='template'){
   insist(typeof p.text==='string'&&p.text.length<=2000&&p.text.includes('{ticket}'),'include_ticket',400);
   tx.update(doc,{template:p.text});
  }else if(p.op==='collector-code'){
   const code=crypto.randomBytes(16).toString('hex').toUpperCase();
   tx.update(doc,{collectorCode:sha(code),until:Date.now()+600000});
   result.code=(db.online==='danmart'?'F':'T')+code;
  }else if(p.op==='revoke-collector')tx.update(doc,{collectorHash:null,collectorCode:null});
  else {insist(p.op==='pause-sales'&&cfg.active);tx.update(doc,{active:false});tx.set(activationRef(db,ID),{enabled:false});tx.update(ref(db,'Lotteries',ID),{status:'hidden'})}
  audit(tx,db,actor,'online_'+p.op,db.online);
  return result;
 });
}
async function collect(db,m){
 const doc=control(db);
 if(m.op==='bind')return db.runTransaction(async tx=>{
  const cfg=(await tx.get(doc)).data();
  insist(cfg?.collectorCode&&cfg.until>Date.now()&&cfg.collectorCode===sha(m.code)&&collectorMatch(m,cfg.payment));
  const token=crypto.randomBytes(32).toString('hex');
  tx.update(doc,{collectorHash:sha(token),collectorCode:null});
  audit(tx,db,{device:'pc1',channel:'collector'},'collector_bound',db.online);
  return {token};
 });
 insist(typeof m.token==='string'&&m.token.length===64);
 const actor={device:'pc1',channel:'collector',collectorHash:sha(m.token)};
 const cfg=(await doc.get()).data();authorize(cfg,actor);
 insist(collectorMatch(m,cfg.payment));
 if(m.op==='stop')return db.runTransaction(async tx=>{
  authorize((await tx.get(doc)).data(),actor);tx.update(doc,{collectorHash:null});audit(tx,db,actor,'collector_stopped',db.online);return {};
 });
 if(m.op==='pulse')return dispatch(db,actor,{op:'heartbeat',online:m.online,accountHash:m.accountHash,tail:m.tail});
 insist(['credit','gap'].includes(m.op)&&m.event?.op===m.op);
 if(m.op==='credit')insist(require('./internal-credit.cjs').internal(m.event.internalReference)&&collectorMatch(m.event,cfg.payment));
 return dispatch(db,actor,m.event);
}
async function run(db,actor,p,deps={}){
 if(p.op==='draft')return confirmation(db,actor,p);
 if(['preferences','daily','template','collector-code','revoke-collector','pause-sales'].includes(p.op))return admin(db,actor,p);
 insist([...paired.management,...paired.methods,'proof','attach-ft','match-bank','approve-bank','activity','ledger','final-draw',
  'history-import','history-report','bank-review','resume','resolve-gap','reject','acknowledge'].includes(p.op));
 if(p.op==='final-draw')deps={...deps,env:{DM4_DRAW_ENABLED:String(drawn(db,process.env))}};
 const result=await dispatch(db,actor,p,deps);
 if(['manual','complete','resume','correct','approve-bank'].includes(p.op)){
  const id=result.id||p.id,r=(await ref(db,'Orders',id).get()).data();
  insist(r&&(!actor.scope||actor.scope===r.channel));
  return {...result,id,state:r.state,reference:r.senderReference||(!r.internalReference?r.reference:'')||''};
 }
 return result;
}
async function handle(root,base,token,body,res,gm){
 try{
  const db=scoped(root,body.lotteryId),p=body.payload;
  insist(p&&typeof p.op==='string');
  let result;
  if(body.action==='danmart-manage')result=await manage(root,base,await gm(),db.online,p);
  else if(body.collector===true)result=await collect(db,p);
  else{
   let actor;
   if(body.operatorStation===true)actor=await paired.authenticate(db,body);
   else if(body.manager===true){
    const caller=await gm(),c=(await control(db).get()).data();
    insist(db.online==='danmart-test'&&c?.manager&&caller?.firebase?.sign_in_second_factor==='totp'&&c.administrator==='gm_'+sha(caller.uid));
    actor={uid:c.administrator};
   }else{
    const {caller}=await verifyStaff(root,base,token);
    const c=(await control(db).get()).data();
    insist(c&&!c.manager&&c.tenantId===caller.firebase.tenant&&c.administrator===caller.uid);
    actor={uid:caller.uid};
   }
   result=actor.paired?{paired:true}:await run(db,actor,p);
  }
  return res.status(200).json({ok:true,...result});
 }catch(e){return res.status([400,401,403,404,409,423].includes(e.statusCode)?e.statusCode:503).json({ok:false,error:e.safeCode||'workflow_unavailable'})}
}
module.exports={handle,scoped,manage,released,count,run,collect};
