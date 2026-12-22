'use strict';
// Trusted operator process only. No route, public registration, USB secret or employee bootstrap.
const {ID,control,insist}=require('../../lib/dan-mart/policy.cjs');
const {staffTenant}=require('../../lib/dan-mart/auth.cjs');
const {validate,stage}=require('./staff.cjs');
const {openRegister}=require('./open-register.cjs');
async function commissionAdmin(db,tenant,input,by,step,password){
 const plan=validate(input);
 insist(input.users.length===1&&input.users[0].uid&&plan.users[0].slot==='administrator'&&
   tenant.tenantId===plan.tenantId&&tenant.tenantId===await staffTenant(db)&&typeof by==='string'&&by.length>=3);
 if(step==='check'||step==='register')return openRegister(db,tenant,plan,by,step==='register');
 insist(step==='prepare'&&typeof password==='string'&&password.length>=16&&password.length<=100&&password.trim()===password);
 insist(!(await control(db).get()).exists&&!(await db.collection('lotteries').doc(ID).get()).exists);
 const u=plan.users[0];
 await stage(tenant,plan);
 const r=await tenant.getUser(u.uid);
 insist(r.disabled&&!r.emailVerified&&r.email===u.email&&r.tenantId===tenant.tenantId);
 await tenant.updateUser(u.uid,{password,disabled:false});
 return {verificationRequired:true,purchases:false};
}
module.exports={commissionAdmin};
