'use strict';
const {adminTenantId,requireAdminIsolation}=require('../admin-auth');
const {insist}=require('./policy.cjs');
async function staffTenant(db){
 const [policy,other]=await Promise.all([db.collection('securityConfiguration').doc('dm4Auth').get(),adminTenantId(db)]);
 const id=policy.data()?.tenantId;
 insist(other&&id!==other&&typeof id==='string'&&/^[a-zA-Z0-9-]{1,128}$/.test(id),'staff_login_unavailable',503);
 return id;
}
async function verifyStaff(db,base,token){
 const id=await staffTenant(db);
 await requireAdminIsolation(db);
 const auth=base.tenantManager().authForTenant(id);
 let caller;
 try{caller=await auth.verifyIdToken(token,true)}catch{insist(false,'invalid_session',401)}
 const age=Math.floor(Date.now()/1000)-Number(caller.auth_time);
 insist(caller.firebase?.tenant===id&&caller.firebase.sign_in_provider==='password'&&caller.email_verified===true&&
  typeof caller.uid==='string'&&caller.uid.length>0&&Number.isFinite(age)&&age>=-60&&age<28800,'staff_signin_required');
 return {auth,caller};
}
module.exports={staffTenant,verifyStaff};
