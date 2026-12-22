'use strict';
const crypto=require('node:crypto');
const {ID,payment,validated,collectorMatch,control,ref,stations,insist,audit,key,sha}=require('./policy.cjs');
const {staffTenant}=require('./auth.cjs');
const {requireAdminIsolation}=require('../admin-auth');
const {validate}=require('../../tools/dan-mart/staff.cjs');
const {openRegister}=require('../../tools/dan-mart/open-register.cjs');
const office=require('../../tools/dan-mart/office-stations.cjs');
const {armed}=require('./launch.cjs');
const setup=db=>ref(db,'Setup',ID);
const pending=db=>ref(db,'Commission',ID);
const ms=t=>t?.toMillis?.()||0;
async function check(tx,db,actor){
 const [who,admin,staff]=await tx.getAll(db.collection('users').doc(actor.uid),
   db.doc('securityConfiguration/adminAuth'),db.doc('securityConfiguration/dm4Auth'));
 insist(who.data()?.role==='generalAdmin'&&actor.realm&&admin.data()?.tenantId===actor.realm&&
   admin.data()?.publicAdminRecoveryBlocked===true&&staff.data()?.tenantId===actor.tenant&&actor.realm!==actor.tenant,'manager_required');
}
async function transaction(db,actor,fn){
 return db.runTransaction(async tx=>{
  await check(tx,db,actor);
  const [doc,s,lot,act,pub]=await tx.getAll(control(db),setup(db),ref(db,'Lotteries',ID),
    db.doc('autoApprovalActivations/'+ID),db.doc('lotteries/'+ID));
  const c=doc.data(),l=lot.data(),a=l?.paymentAccounts?.[0];
  const current=payment(c||s.data()),{price:PRICE,account:ACCOUNT}=current;
  insist(!pub.exists&&(!c?!lot.exists&&!act.exists:c.staffOnly===true&&c.tenantId===actor.tenant&&
   l?.publicSubmissions===false&&l.price===PRICE&&(l.paymentRevision??0)===current.revision&&l.allocation==='random_without_replacement'&&
   l.paymentAccounts.length===1&&a.bank==='CBE'&&a.holderName===ACCOUNT.holderName&&a.number&&a.number===ACCOUNT.number),'register_mismatch',409);
  return fn(tx,c,s.data()||{},current,l,act);
 });
}
function available(c){insist(c&&c.active===false&&c.installationAccepted===false,'setup_locked',423)}
async function report(db,actor,auth){
 const {c,s,current}=await transaction(db,actor,(tx,c,s,current)=>({c,s,current}));
 const [link,gaps,sources,pc1,...pcs]=await Promise.all([pending(db).get(),
   db.collection('dm4Gaps').where('state','==','open').limit(101).get(),db.collection('dm4Sources').get(),
   ref(db,'Presence','pc1').get(),...['pc2','pc3','pc4'].map(id=>ref(db,'StationRequests',id).get())]);
 const account=async uid=>{
  if(!uid)return null;
  let u;
  try{u=await auth.getUser(uid)}catch(e){if(e.code==='auth/user-not-found')return null;throw e}
  insist(u.tenantId===actor.tenant);
  return {name:u.displayName,email:u.email,verified:u.emailVerified,disabled:u.disabled,uid};
 };
 const admin=await account(c?.administrator),invite=await account(s.invite?.uid);
 const rows=Object.entries(stations).map(([id,ch],i)=>{
  const ws=c?.workstations?.[id],uid=i?ws?.uid:c?.administrator;
  const last=(i?pcs[i-1]:pc1).data(),src=sources.docs.find(x=>x.id===ch)?.data();
  const device=c?.devices.find(d=>d.id===id),pub=device?.publicKey||s.devices?.[id]?.publicKey;
  return {id,ch,name:i?ws?.name:admin?.name,paired:!!uid,seen:uid&&last?.uid===uid?last.seen:0,
    until:c?.pairing?.[id]?.until||0,sourceUntil:s.codes?.[id]?.until||0,
    fingerprint:pub?sha(pub).slice(0,16):'',registered:!!device?.enabled,online:!!device?.enabled&&src?.online===true&&ms(src.at)>Date.now()-120000,
    last:ms(src?.at),backlog:src?.backlog||0};
 });
 return {payment:current,collectorVerified:collectorMatch(sources.docs.find(d=>d.id==='collector')?.data(),current),admin,invite,pending:!!s.invite,configured:!!current.account.number,active:c?.active===true,accepted:!!c?.installationAccepted||!!c?.startMs,
  owner:link.data()?.owner||"",retire:s.retire||"",registered:!!c,linked:!!link.data()?.pin,telegramConfirmed:!!link.data()?.confirmed,
  armed:armed(process.env)&&c?.lastRelease!==process.env.DM4_RELEASE_SHA256,released:!!c?.releaseHash&&c.releaseHash===process.env.DM4_RELEASE_SHA256&&armed(process.env),
  rows,errors:gaps.docs.map(d=>{const g=d.data();return [g.channel,g.problem,ms(g.at)]})};
}
async function inviteAdmin(db,actor,auth,p){
 const email=String(p.email||'').trim().toLowerCase();
 insist(email!==actor.email&&!/\+dm4/i.test(email),'check_client_address_and_account',409);
 let plan;
 try{plan=validate({lotteryId:ID,tenantId:actor.tenant,users:[{slot:'administrator',email,displayName:p.name}]})}
 catch{insist(false,'invalid_name_or_email',400)}
 const u=plan.users[0];
 await transaction(db,actor,(tx,c,s)=>{
  insist(payment(c||s).account.number&&!s.retire&&!s.invite&&!c?.active&&(c?.administrator||'')===p.current&&(!c||p.replace===true),'refresh_before_replacing',409);
  tx.set(setup(db),{invite:{...u,prior:p.current}},{merge:true});
  audit(tx,db,actor,'manager_invited_admin',u.uid,{previous:p.current});
 });
 try{
  await auth.createUser({uid:u.uid,displayName:u.displayName,email,password:crypto.randomBytes(36).toString('hex'),emailVerified:false});
 }catch(e){
  if(e.code==='auth/email-already-exists')await discard(db,actor,u.uid);
  insist(false,'check_invitation_or_existing_email',409);
 }
 return mail(db,actor,auth,u.uid);
}
async function discard(db,actor,uid){
 await transaction(db,actor,(tx,c,s)=>{
  insist(uid&&s.invite?.uid===uid&&uid!==c?.administrator);
  tx.update(setup(db),{invite:null});
  audit(tx,db,actor,'manager_cancelled_invite',uid);
 });
}
async function mail(db,actor,auth,uid){
 const u=await transaction(db,actor,async(tx,c,s)=>{
  insist(uid&&(uid===s.invite?.uid||uid===c?.administrator));
  const v=await auth.getUser(uid);
  insist(v.tenantId===actor.tenant&&!v.disabled&&v.email,'account_unavailable',409);
  audit(tx,db,actor,'manager_password_email_requested',uid);
  return v;
 });
 // The browser sends Firebase's own reset email in the isolated tenant. No reset link is returned.
 return {address:u.email,tenant:actor.tenant};
}
async function confirm(db,actor,auth,p){
 const item=await transaction(db,actor,(tx,c,s)=>{
  insist(s.invite&&s.invite.uid===p.uid&&s.invite.prior===(c?.administrator||'')&&!c?.active);
  return s.invite;
 });
 const {prior,...u}=item;
 const verify=async()=>{
  const record=await auth.getUser(u.uid);
  insist(record.tenantId===actor.tenant&&record.email===u.email&&record.emailVerified&&!record.disabled,'verify_client_email_first',409);
 };
 await verify();
 if(!prior){
  await openRegister(db,auth,{lotteryId:ID,tenantId:actor.tenant,users:[u]},actor.uid,true,async tx=>{
   await check(tx,db,actor);
   const staged=(await tx.get(setup(db))).data();
   insist(staged?.invite?.uid===u.uid);
   tx.update(setup(db),{invite:null});
   return staged.payment;
  });
 }else{
  await transaction(db,actor,async(tx,c,s)=>{
   insist(c?.administrator===prior&&!c.active&&s.invite?.uid===u.uid&&p.replace===true,'replacement_changed',409);
   await verify();
   tx.update(control(db),{administrator:u.uid,pairing:{},releaseHash:null});
   tx.update(setup(db),{invite:null,codes:{},retire:prior});
   audit(tx,db,actor,'manager_replaced_admin',u.uid,{previous:prior});
  });
  await retire(db,actor,auth,prior);
 }
 return {};
}
async function retire(db,actor,auth,uid){
 await transaction(db,actor,(tx,c,s)=>insist(uid&&s.retire===uid&&uid!==c.administrator));
 await auth.updateUser(uid,{disabled:true});await auth.revokeRefreshTokens(uid);
 await transaction(db,actor,(tx,c,s)=>{
  insist(s.retire===uid&&uid!==c.administrator);
  tx.update(setup(db),{retire:null});audit(tx,db,actor,'manager_retired_admin',uid);
 });
 return {};
}
async function manageAccount(db,actor,auth,p){
 const disabled=p.op==='disable';
 await transaction(db,actor,(tx,c)=>{
  insist(c&&p.uid===c.administrator);
  audit(tx,db,actor,'manager_requested_'+p.op,p.uid);
  if(disabled)tx.update(control(db),{pairing:{},releaseHash:null});
 });
 await auth.revokeRefreshTokens(p.uid);
 await auth.updateUser(p.uid,{disabled});
 await transaction(db,actor,(tx,c)=>{
  insist(p.uid===c.administrator);
  audit(tx,db,actor,'manager_completed_'+p.op,p.uid);
 });
 return {};
}

async function sourceCode(db,actor,p){
 const id=p.slot;
 insist(Object.hasOwn(stations,id));
 return transaction(db,actor,(tx,c,s)=>{
  available(c);
  insist(!c.devices.length,'already_registered',409);
  const codes={...s.codes},devices={...s.devices},code=id.toUpperCase()+'-'+crypto.randomBytes(16).toString('hex').toUpperCase();
  if(p.op==='source-code')codes[id]={hash:key('source',code),until:Date.now()+600000,by:actor.uid};
  else {delete codes[id];delete devices[id]}
  tx.set(setup(db),{...s,codes,devices});
  audit(tx,db,actor,'manager_'+p.op,id);
  return codes[id]?{code,until:codes[id].until}:{};
 });
}
async function enroll(db,b){
 const {device:id,payload:p,at,signature}=b;
 insist(Object.hasOwn(stations,id)&&Number.isSafeInteger(at)&&Math.abs(at-Date.now())<90000&&
   p?.op==='source-pair'&&typeof p.extension==='string'&&typeof p.code==='string'&&/^PC[1-4]-[A-F0-9]{32}$/.test(p.code)&&
   typeof p.publicKey==='string'&&p.publicKey.length===60&&typeof signature==='string'&&signature.length===88);
 const d=office.station(id,p);
 const pub=crypto.createPublicKey({key:Buffer.from(p.publicKey,'base64'),type:'spki',format:'der'});
 insist(crypto.verify(null,Buffer.from(JSON.stringify([ID,id,at,p])),pub,Buffer.from(signature,'base64')));
 if(id==='pc2')insist(typeof p.digest==='string'&&/^[a-f0-9]{64}$/.test(p.digest)&&p.digest!==process.env.YOAS_DEVICE_SHA256);
 return db.runTransaction(async tx=>{
  const [cfg,doc]=await tx.getAll(control(db),setup(db)),c=cfg.data(),s=doc.data();
  available(c);
  const grant=s?.codes?.[id];
  insist(!c.devices.length&&grant?.until>Date.now()&&grant.hash===key('source',p.code),'invalid_source_code');
  const who=await tx.get(db.collection('users').doc(grant.by));
  insist(who.data()?.role==='generalAdmin');
  const devices={...s.devices},codes={...s.codes};
  insist(!Object.entries(devices).some(([other,v])=>other!==id&&v.publicKey===p.publicKey),'duplicate_workstation',409);
  delete codes[id];
  devices[id]={publicKey:p.publicKey,extension:p.extension,...(id==='pc2'?{digest:p.digest}:{})};
  tx.update(doc.ref,{devices,codes});
  audit(tx,db,{uid:grant.by},'source_enrolled',id,{fingerprint:sha(p.publicKey)});
  return {config:{...d,lotteryId:ID,authorized:true}};
 });
}
async function manager(db,base,caller,p){
 await requireAdminIsolation(db);
 const tenant=await staffTenant(db),realm=caller.firebase?.tenant;
 insist(caller.firebase?.sign_in_second_factor==='totp'&&realm&&tenant!==realm&&typeof p?.op==='string','manager_required');
 const actor={uid:caller.uid,realm,tenant,email:caller.email?.toLowerCase()};
 const guard=tx=>check(tx,db,actor);
 const auth=base.tenantManager().authForTenant(tenant);
 insist(auth.tenantId===tenant);
 switch(p.op){
 case 'save-payment':return transaction(db,actor,(tx,c,s,current,l,act)=>{
  insist(!c||(c.managed===true&&c.active===false&&l.status==='hidden'&&!l.drawnAt&&l.drawnNumber==null&&
   !l.cleanupInProgress&&(!act.exists||act.data().enabled===false)),'pause_sales_first',423);
  insist(p.revision===current.revision&&p.confirm===ID,'refresh_payment_settings',409);
  const next=validated(p.number,typeof p.holder==='string'?p.holder.trim().toUpperCase().replace(/ +/g,' '):'',p.price,current.revision+1);
  insist(current.price!==next.price||current.account.number!==next.account.number||current.account.holderName!==next.account.holderName,'settings_unchanged',409);
  tx.set(setup(db),{payment:next},{merge:true});
  if(c){
   tx.update(control(db),{payment:next,lastRelease:c.releaseHash||c.lastRelease||null,verifiedBinding:null,verifiedAtMs:null,releaseHash:null,installationAccepted:false});
   tx.update(ref(db,'Lotteries',ID),{paymentAccounts:[next.account],price:next.price,paymentRevision:next.revision});
   tx.delete(ref(db,'Sources','collector'));
  }
  tx.create(ref(db,'PaymentVersions',String(next.revision)),{previous:current,next,by:actor.uid,at:new Date()});
  audit(tx,db,actor,'manager_payment_changed',ID,{revision:next.revision,accountTail:next.account.number.slice(-4),price:next.price});
  return {};
 });
 case 'report':return report(db,actor,auth);
 case 'invite':return inviteAdmin(db,actor,auth,p);
 case 'reset':return mail(db,actor,auth,p.uid);
 case 'confirm':return confirm(db,actor,auth,p);
 case 'cancel':{
  const uid=await transaction(db,actor,(tx,c,s)=>{insist(s.invite&&s.invite.uid!==c?.administrator);return s.invite.uid});
  await discard(db,actor,uid);
  try{await auth.updateUser(uid,{disabled:true})}catch(e){if(e.code!=='auth/user-not-found')throw e}
  return {};
 }
 case 'disable':case 'reactivate':return manageAccount(db,actor,auth,p);
 case 'retire':return retire(db,actor,auth,p.uid);
 case 'issue-code':case 'deactivate':case 'revoke-code':
  return require('./workstations.cjs').manage(db,actor,p,guard);
 case 'source-code':case 'source-revoke':return sourceCode(db,actor,p);
 case 'register':{
  const devices=await transaction(db,actor,(tx,c,s)=>{
   available(c);
   insist(Object.keys(stations).every(id=>s.devices?.[id]&&sha(s.devices[id].publicKey).slice(0,16)===p.fingerprints?.[id]),'verify_all_keys',409);
   return s.devices;
  });
  await office.stage(db,actor.uid,devices,async tx=>{
   await guard(tx);
   const s=(await tx.get(setup(db))).data();
   insist(Object.keys(stations).every(id=>require('node:util').isDeepStrictEqual(s.devices[id],devices[id])),'pairing_changed',409);
   insist(!Object.keys(s.codes||{}).length,'cancel_pending_codes',409);
  });
  return {};
 }
 case 'telegram':insist(process.env.DM4_MANAGED_ROUTING==='true'&&process.env.DAN_MART_ROUND_4_LIVE!=='true','routing_unavailable',423);return {code:await office.challenge(db,actor.uid,guard)};
 case 'confirm-telegram':return transaction(db,actor,async(tx,c)=>{
  available(c);
  const link=(await tx.get(pending(db))).data();
  insist(link?.pin&&link.owner&&p.owner===link.owner&&p.confirmed===true);
  tx.update(pending(db),{confirmed:true});
  audit(tx,db,actor,'manager_confirmed_route',ID);
  return {};
 });
 case 'release':return transaction(db,actor,async(tx,c)=>{
  insist(c?.active===false&&c.managed&&c.lastRelease!==process.env.DM4_RELEASE_SHA256,'new_release_required',423);
  const link=(await tx.get(pending(db))).data();
  insist(p.confirm===ID&&p.confirmed===true&&armed(process.env)&&link?.confirmed&&c.devices.length===4,'release_locked',423);
  const [admin,...operators]=await tx.getAll(ref(db,'Presence','pc1'),...['pc2','pc3','pc4'].map(id=>ref(db,'StationRequests',id)));
  const sources=await tx.getAll(...Object.values(stations).map(ch=>ref(db,'Sources',ch)));
  insist(collectorMatch(sources[0].data(),payment(c))&&p.revision===payment(c).revision,'verify_receiver_first',409);
  const cutoff=Date.now()-120000;
  insist([admin,...operators].every((doc,i)=>doc.data()?.seen>cutoff&&doc.data().uid===(i?c.workstations?.['pc'+(i+1)]?.uid:c.administrator))
   &&sources.every(doc=>doc.data()?.online===true&&ms(doc.data().at)>cutoff&&!doc.data().backlog)
   &&(await tx.get(db.collection('dm4Gaps').where('state','==','open').limit(1))).empty,'review_sources_and_alerts',423);
  const owner=await auth.getUser(c.administrator);
  insist(owner.emailVerified&&!owner.disabled,'administrator_unavailable');
  tx.update(control(db),{releaseHash:process.env.DM4_RELEASE_SHA256});
  audit(tx,db,actor,'manager_release_confirmed',ID);
  return {};
 });
 case 'pause':return require('./launch.cjs').launch(db,actor,{op:'pause-sales',confirm:p.confirm},process.env,guard);
 case 'installer':{
  await transaction(db,actor,(tx)=>audit(tx,db,actor,'manager_download_requested',ID));
  const {hash,size}=require('./installer.json');
  const file=require('firebase-admin/storage').getStorage().bucket('tigiray-lottery.firebasestorage.app').file('dm4-installers/'+hash+'.zip');
  const [m]=await file.getMetadata();
  insist(Number(m.size)===size&&m.metadata?.sha256===hash,'installer_unavailable',503);
  const [url]=await file.getSignedUrl({action:'read',version:'v4',expires:Date.now()+180000});
  return {url,hash};
 }
 default:insist(false,'unknown_operation',400);
 }
}
module.exports={manager,enroll};
