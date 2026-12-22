'use strict';
const {terms}=require('./search.cjs');
const {ID,control,authorize,insist,audit,ref,channels,roster}=require('./policy.cjs');
async function management(db,actor,p,tenant){
 const doc=control(db);
 if(p.op==='diagnostics'){
  const result=await db.runTransaction(async tx=>{
   const cfg=(await tx.get(doc)).data(),g=cfg?.grant;
   const allowed=cfg?.support===actor.uid&&g?.uid===actor.uid&&g.until>Date.now()&&g.by===cfg.administrator;
   const rows=allowed?await tx.getAll(...channels.map(c=>ref(db,'Sources',c))):[];
   audit(tx,db,actor,allowed?'access_support':'access_denied',ID,{operation:'diagnostics'});
   return allowed?{until:g.until,health:rows.map((d,i)=>({channel:channels[i],online:d.data()?.online===true,at:d.data()?.at?.toMillis()||0}))}:null;
  });
  insist(result);return result;
 }
 const {employees,ops}=require('./employees.cjs');
 if(ops.includes(p.op))return employees(db,actor,p,tenant);
 return db.runTransaction(async tx=>{
   const cfg=(await tx.get(doc)).data();insist(authorize(cfg,actor)==='administrator');
   let patch={},detail={};
   if(p.op==='grant-support'){
    insist(cfg.support&&Number.isInteger(p.minutes)&&p.minutes>=1&&p.minutes<=60&&typeof p.reason==='string'&&p.reason.trim().length>=5&&p.reason.length<=160);
    patch={grant:{uid:cfg.support,by:actor.uid,until:Date.now()+60000*p.minutes,reason:p.reason.trim()}};
    detail=patch.grant;
   }else if(p.op==='revoke-support'){patch={grant:null};detail={support:cfg.support||null};}
   else insist(false);
   const v={...cfg,...patch};roster(v);
   if(Object.keys(patch).length)tx.update(doc,patch);
   audit(tx,db,actor,'access_'+p.op,ID,detail);
   return {assignments:v.assignments,support:!!v.support,until:v.grant?.until||0};
 });
}
async function actions(db,actor,p,deps){
 if(p.op==='correct'){
   insist(typeof p.name==='string'&&/^[\p{L}][\p{L}\p{M} .'’-]{1,89}$/u.test(p.name)&&/^0[79]\d{8}$/.test(p.phone)&&typeof p.note==='string'&&p.note.trim().length>=5&&p.note.length<=200);
 }
 insist(/^dm4_[a-f0-9]{64}$/.test(p.id));
 return db.runTransaction(async tx=>{
   const doc=ref(db,'Orders',p.id);
   const [cfg,s]=await tx.getAll(control(db),doc),r=s.data();
   const role=authorize(cfg.data(),actor);
   insist(r&&(role==='administrator'||actor.scope===r.channel));
   if(p.op==='draft'){
    insist(r.state==='approved'&&r.ticket&&!r.alert&&r.route&&!r.flags.length);
    audit(tx,db,actor,'access_ticket_draft',p.id,{channel:r.channel});
    return {route:r.route.slice(0,12),channel:r.channel,draft:'Name — '+r.names[0]+'\nTicket — '+r.ticket};
   }
   await require('./policy.cjs').gate(tx,db,actor,deps?.env||process.env);
   insist(r.state==='incomplete'&&!r.alert&&!r.flags.length&&r.updatedAt.toMillis()===p.at&&Date.now()-r.createdAt.toMillis()<1800000,'unsafe_correction',409);
   const missing=r.missing.filter(x=>!['name','phone'].includes(x));
   tx.update(doc,{search:terms({...r,names:[p.name],phones:[p.phone]}),names:[p.name],phones:[p.phone],missing,state:missing.length?'incomplete':'unsubmitted',updatedAt:new Date()});
   audit(tx,db,actor,'customer_correction',p.id,{previous:{names:r.names,phones:r.phones},next:[p.name,p.phone],note:p.note,channel:r.channel});
   return {state:missing.length?'incomplete':'unsubmitted'};
 });
}
module.exports={management,actions};
