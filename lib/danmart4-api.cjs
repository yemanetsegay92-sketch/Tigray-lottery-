'use strict';
const R=require('./danmart4.cjs');
const {insist}=require('./dan-mart/policy.cjs');
const {staffTenant,verifyStaff}=require('./dan-mart/auth.cjs');
const {validateTelegramInitData,botLink}=require('../api/telegram/_lib');
const {readFinalReceipt}=require('./checket-private-receipt');
const {lookup}=require('./dan-mart/search.cjs');
async function identity(db,base,token,body,gm){
 if(body.mode==='manager'){
  const {profile,caller}=await gm();insist(profile.role==='generalAdmin');
  return {role:'generalAdmin',uid:caller.uid};
 }
 if(body.mode==='telegram'){
  let t;
  try{t=validateTelegramInitData(body.initData,28800)}catch{}
  insist(t&&Number.isSafeInteger(t.user.id)&&t.user.id>0&&!t.user.is_bot&&t.authDate<=Date.now()/1000+30,'reopen_in_bot',401);
  return {role:'employee',uid:'telegram:'+t.user.id};
 }
 if(body.mode==='web'){
  let u;try{u=await base.verifyIdToken(token,true)}catch{}
  insist(u&&!u.firebase?.tenant&&u.email_verified===true,'verified_website_login_required',401);
  return {role:'employee',uid:'web:'+u.uid};
 }
 const {caller}=await verifyStaff(db,base,token);
 return {role:'administrator',uid:caller.uid,tenant:caller.firebase.tenant};
}
async function load(db,a,id){
 insist(typeof id==='string'&&/^[0-9a-f]{40}$/.test(id));
 const r=(await R.request(db,id).get()).data();
 insist(r?.lotteryId===R.ID&&(R.admin(a)||r.submittedBy===a.uid));
 return r;
}
function present(id,r,q,manager){
 return {id,preferred:r.preferred||'',awaiting:q?.state==='awaiting_number',name:r.name,phone:r.phone,status:r.status,total:r.total,ticket:r.ticket||'',employee:r.employee,
  submitted:r.createdAt.toMillis(),inReview:q?.state==='manual_review',reason:r.reason||q?.reasonCode||q?.state||'',source:r.source,
  ...(manager?{reference:r.reference||r.receiptExtraction?.reference||'',reviewable:r.status==='pending'&&q?.state==='manual_review',
   provider:q?.firstCheckEtResult?{time:q.firstCheckEtResult.transactionDate||'',amount:q.firstCheckEtResult.amount??null,
    reference:q.firstCheckEtResult.reportedTransactionNumber||'',receiver:q.firstCheckEtResult.providerReceiverCheck||''}:null}:{}),
  ...(r.status==='approved'?{message:R.confirmation(r)}:{})};
}
async function run(db,a,p,deps={}){
 let c=(await R.cfg(db).get()).data();const manager=R.admin(a);
 if(c&&!c.cutoff&&a.role==='generalAdmin'){await R.pinCutoff(db);c=(await R.cfg(db).get()).data()}
 if(!c&&a.role==='generalAdmin'&&p.op==='list')return {uncreated:true};
 R.access(c,a);
 if(p.op==='availability'){
  const N=require('./danmart4-numbers.cjs'),preferred=N.preference(p.preferred);
  insist(preferred,'enter_number',400);
  return db.runTransaction(async tx=>{
   const fresh=(await tx.get(R.cfg(db))).data();R.access(fresh,a);
   return {preferred,available:await N.available(tx,db,fresh,preferred),provisional:!R.canIssue(fresh)};
  });
 }
 if(p.op==='choose'){
  await load(db,a,p.id);
  await R.finish(db,p.id,p,a,deps.env);return run(db,a,{op:'one',id:p.id},deps);
 }
 if(['prepare','range','start','pause','employee'].includes(p.op)){
  await R.configure(db,a,p,deps.env);return {};
 }
 if(p.op==='submit'||p.op==='one'){
  const id=p.op==='submit'?await R.submit(db,a,p,deps):p.id;
  const r=await load(db,a,id),q=(await R.queue(db,id).get()).data();
  R.access((await R.cfg(db).get()).data(),a);
  return {row:present(id,r,q,manager)};
 }
 if(p.op==='list'){
  const l=(await R.lot(db).get()).data();
  let query=db.collection('ticketRequests');
  if(p.search){
   const term=lookup(p.search);
   query=query.where('dm4Search','array-contains',R.code(manager?term:a.uid+'|'+term));
  }else query=manager?query.where('lotteryId','==',R.ID):query.where('dm4Employee','==',a.uid);
  query=query.orderBy(require('firebase-admin/firestore').FieldPath.documentId(),'asc');
  if(p.after){insist(typeof p.after==='string'&&/^[a-f0-9]{40}$/.test(p.after));query=query.startAfter(p.after)}
  const items=(await query.limit(51).get()).docs,visible=items.slice(0,50);
  const jobs=visible.length?await db.getAll(...visible.map(d=>R.queue(db,d.id))):[];
  const rows=visible.map((d,i)=>{
   const r=d.data();insist(r.lotteryId===R.ID&&(manager||r.submittedBy===a.uid));return present(d.id,r,jobs[i].data(),manager);
  });
  const fresh=(await R.cfg(db).get()).data();R.access(fresh,a);
  return {role:a.role,rows,after:items.length>50?visible[49].id:null,cutoff:fresh.cutoff.seconds*1000,fraction:String(fresh.cutoff.nanoseconds).padStart(9,"0"),price:R.PRICE,
   preparing:R.preparing(fresh),issuing:R.canIssue(fresh),active:R.effective(l,fresh,deps.env).status==='active',range:[fresh.min,fresh.max],remaining:fresh.remaining,
   ...(manager?{employees:Object.values(fresh.employees),enabled:fresh.enabled,series:fresh.series,sold:fresh.sold,revenue:fresh.sold*R.PRICE,
    tail:fresh.account.slice(-4),bot:botLink('danmart4')}:{} )};
 }
 insist(manager);
 if(p.op==='daily'){
  insist(typeof p.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(p.date));
  const rows=(await R.lot(db).collection('daily').where('date','==',p.date).get()).docs.map(d=>d.data());
  return {rows};
 }
 const r=await load(db,a,p.id);
 if(p.op==='proof'){
  const file=await readFinalReceipt(r);return {mime:file.mime,bytes:file.buffer.toString('base64')};
 }
 insist(['approve','reject'].includes(p.op));
 if(p.op==='approve'){
  const file=await readFinalReceipt(r);
  insist(require('./dan-mart/policy.cjs').sha(file.buffer)===r.digest,'receipt_changed',409);
 }
 await R.finish(db,p.id,p,a,deps.env);return run(db,a,{op:'one',id:p.id},deps);
}
async function handle(db,auth,token,body,res,gm){
 try{
  const a=await identity(db,auth,token,body,gm),p=body.payload;
  insist(typeof p?.op==='string');
  if(p.op==='create'){
   insist(a.role==='generalAdmin');
   const tenant=await staffTenant(db);
   const user=await auth.tenantManager().authForTenant(tenant).getUserByEmail(p.email.trim());
   insist(user.tenantId===tenant&&!user.disabled&&user.emailVerified&&user.providerData.some(x=>x.providerId==='password'),'existing_verified_administrator_required',409);
   await R.create(db,a,{administrator:user.uid,tenant,number:p.number});
   return res.status(200).json({ok:true});
  }
  if(p.op==='employee'&&!p.remove&&p.email){
   insist(R.admin(a));R.access((await R.cfg(db).get()).data(),a);
   const u=await auth.getUserByEmail(p.email.trim());insist(u.emailVerified&&!u.disabled&&!u.tenantId,'verified_website_account_required',409);
   p.id='web:'+u.uid;
  }
  if(a.role==='employee'&&p.op==='list'&&!(await R.cfg(db).get()).data()?.employees?.[R.code(a.uid)])
    return res.status(403).json({ok:false,error:'Ask the lottery administrator to authorize '+a.uid});
  return res.status(200).json({ok:true,...await run(db,a,p)});
 }catch(e){
  return res.status([400,401,403,409,423].includes(e.statusCode)?e.statusCode:503).json({ok:false,error:e.safeCode||'Staff request failed. Check your session and retry.'});
 }
}
module.exports={identity,run,handle};
