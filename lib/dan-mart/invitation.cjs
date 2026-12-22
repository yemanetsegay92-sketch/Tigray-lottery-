'use strict';
const {ID,sha,audit,control,ref}=require('./policy.cjs');
const {staffTenant}=require('./auth.cjs');
const {requireAdminIsolation}=require('../admin-auth');

// Only an independently issued, server-only first administrator grant is redeemable.
// No email lookup, password recovery or invitation issuance is exposed here.
function eligible(g,invite,tenant){
 return g?.state==='issued'&&Number.isSafeInteger(g.expires)&&g.expires>Date.now()&&
   g.expires<=Date.now()+3600000&&g.tenant===tenant&&invite?.slot==='administrator'&&
   invite.prior===''&&invite.uid===g.uid&&/^dm4_[a-f0-9-]{36}$/.test(g.uid)&&
   typeof invite.email==='string'&&sha(invite.email)===g.address;
}
function matches(user,g){
 return user.uid===g.uid&&user.tenantId===g.tenant&&!user.disabled&&!user.emailVerified&&
  !user.metadata.lastSignInTime&&Date.parse(user.metadata.creationTime)===g.created&&
  user.tokensValidAfterTime===g.version&&sha(user.email)===g.address&&
  user.providerData.some(p=>p.providerId==='password');
}
async function redeem(db,base,{token,password}){
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||typeof password!=='string'||
   password.length<16||password.length>100||password.trim()!==password||Buffer.byteLength(password)>256)return false;
 const grant=ref(db,'InvitationGrants',sha(token));
 if(!(await grant.get()).exists)return false;
 await requireAdminIsolation(db);
 const tenant=await staffTenant(db),auth=base.tenantManager().authForTenant(tenant);
 const g=await db.runTransaction(async tx=>{
  const [doc,s,c,policy]=await tx.getAll(grant,ref(db,'Setup',ID),control(db),db.doc('securityConfiguration/dm4Auth'));
  const data=doc.data();
  if(c.exists||policy.data()?.tenantId!==tenant||!eligible(data,s.data()?.invite,tenant))return null;
  if(!matches(await auth.getUser(data.uid),data))return null;
  tx.update(grant,{state:'consumed',usedAt:new Date()});
  audit(tx,db,{uid:data.uid},'invitation_claimed',ID);
  return data;
 });
 if(!g)return false;
 const [setup,user,c]=await Promise.all([ref(db,'Setup',ID).get(),auth.getUser(g.uid),control(db).get()]);
 if(c.exists||!eligible(g,setup.data()?.invite,tenant)||!matches(user,g))return false;
 // Possession of the single-use secret sent to this exact mailbox proves ownership.
 await auth.updateUser(g.uid,{password,emailVerified:true});
 await db.runTransaction(async tx=>{
  tx.update(grant,{state:'completed',completedAt:new Date()});
  audit(tx,db,{uid:g.uid},'invitation_password_set',ID);
 });
 return true;
}
module.exports={redeem,eligible,matches};
