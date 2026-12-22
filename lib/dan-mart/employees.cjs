'use strict';
const {randomUUID}=require('node:crypto');
const {ID,control,authorize,insist,audit,channels,roster}=require('./policy.cjs');
const ops=['create-employee','edit-employee','employee-login','reset-password','employee-history','staff'];
function validateFields(p){
 insist(typeof p.name==='string'&&p.name.trim().length>=2&&p.name.length<=100&&
  typeof p.email==='string'&&p.email.length<=254&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim())&&
  channels.slice(0,3).includes(p.channel),'invalid_employee',400);
 return {displayName:p.name.trim(),email:p.email.trim().toLowerCase()};
}
function password(p){
 insist(typeof p.password==='string'&&p.password.length>=16&&p.password.length<=100&&p.password.trim()===p.password,'use_16_to_100_characters',400);
 return p.password;
}
async function employees(db,actor,p,tenant){
 const doc=control(db);
 function allowed(cfg,member){
   insist(authorize(cfg,actor)==='administrator'&&tenant?.tenantId&&tenant.tenantId===cfg.tenantId);
   if(member)insist(cfg.employees.includes(member)&&member!==actor.uid);
   return cfg;
 }
 const creating=p.op==='create-employee';
 const uid=creating?'dm4_'+randomUUID():p.uid;
 if(!creating&&p.op!=='staff')insist(typeof uid==='string'&&uid.length>0);
 const cfg=allowed((await doc.get()).data(),creating||p.op==='staff'?null:uid);
 if(p.op==='staff'){
   const people=await Promise.all(cfg.employees.map(async id=>{
     const r=await tenant.getUser(id);insist(r.tenantId===cfg.tenantId);
     return [id,{name:r.displayName||'',email:r.email,disabled:r.disabled,verified:r.emailVerified}];
   }));
   await db.runTransaction(async tx=>{
    const latest=allowed((await tx.get(doc)).data());
    insist(JSON.stringify(latest.assignments)===JSON.stringify(cfg.assignments),'refresh_staff',409);
    audit(tx,db,actor,'access_staff',ID);
   });
   return {people:Object.fromEntries(people),assignments:cfg.assignments,support:!!cfg.support,until:cfg.grant?.until||0};
 }
 if(p.op==='employee-history'){
   const log=db.collection('dm4Audit');
   let q=log.where('participants','array-contains',uid).orderBy(require('firebase-admin/firestore').FieldPath.documentId(),'desc');
   if(p.after){insist(/^[0-9]{13}_[a-f0-9-]{36}$/.test(p.after));q=q.startAfter(p.after);}
   const docs=(await q.limit(101).get()).docs;
   await db.runTransaction(async tx=>{allowed((await tx.get(doc)).data(),uid);audit(tx,db,actor,'access_employee_history',ID,{employee:uid})});
   return {rows:docs.slice(0,100).map(d=>{const r=d.data();return [r.at.toDate().toISOString(),r.by,r.operation||'',r.action,r.channel||'',r.id,r.note||'']}),after:docs.length>100?docs[99].id:null};
 }
 const editing=p.op==='edit-employee';
 const change=creating||editing?validateFields(p):{};
 if(creating||p.op==='reset-password')change.password=password(p);
 if(p.op==='employee-login'){insist(typeof p.enable==='boolean');change.disabled=!p.enable}
 const previous=creating?null:await tenant.getUser(uid);
 if(previous){
   insist(previous.tenantId===cfg.tenantId&&previous.uid===uid);
   if(editing&&previous.email!==change.email){change.emailVerified=false;change.password=password(p)}
 }
 const detail={employee:uid,operation:p.op,channel:p.channel||cfg.assignments[uid],priorChannel:cfg.assignments[uid]||null};
 if(editing)Object.assign(detail,{priorName:previous.displayName||'',priorEmail:previous.email,newEmail:change.email,newName:change.displayName});
 if(p.op==='employee-login')detail.enable=p.enable;
 const opId=randomUUID(),lock=db.collection('dm4StaffChanges').doc(uid);
 async function log(action,apply){
  await db.runTransaction(async tx=>{
    const current=allowed((await tx.get(doc)).data(),creating?null:uid);
    const state=(await tx.get(lock)).data();
    if(action==='requested'){
      insist(!state||state.at<Date.now()-300000,'staff_change_in_progress',409);
      tx.set(lock,{opId,at:Date.now()});
    }else{
      insist(state?.opId===opId,'refresh_staff',409);
      if(apply&&(creating||editing)){
        const patch={employees:creating?[...current.employees,uid]:current.employees,assignments:{...current.assignments,[uid]:p.channel}};
        roster({...current,...patch});tx.update(doc,patch);
      }
      if(action!=='assigned')tx.delete(lock);
    }
    audit(tx,db,actor,'employee_'+action,opId,detail);
  });
 }
 await log('requested',false);
 try{
   if(creating)await tenant.createUser({uid,...change,disabled:true,emailVerified:false});
   else{
     if(editing||p.op==='reset-password'||change.disabled===true){
       await tenant.updateUser(uid,{disabled:true});
       await tenant.revokeRefreshTokens(uid);
     }
     await tenant.updateUser(uid,change);
   }
   if(creating||editing)await log('assigned',true);
   if(creating||((editing||p.op==='reset-password')&&!previous.disabled))await tenant.updateUser(uid,{disabled:false});
   await log('completed',false);
 }catch(e){
   await log('failed',false).catch(()=>{});
   insist(false,e.code==='auth/email-already-exists'?'email_in_use':'staff_update_failed_check_status',409);
 }
 return {saved:true};
}
module.exports={employees,ops};
