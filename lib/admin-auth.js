'use strict';

const failure=(message,statusCode)=>Object.assign(new Error(message),{statusCode});

async function adminAuthPolicy(db){
 const policy=await db.collection('securityConfiguration').doc('adminAuth').get();
 if(!policy.exists)return null;
 const {tenantId,publicAdminRecoveryBlocked}=policy.data()||{};
 if(typeof tenantId!=='string'||!/^[A-Za-z0-9-]{1,128}$/.test(tenantId))
  throw failure('Administrator authentication policy is invalid.',503);
 return {tenantId,publicAdminRecoveryBlocked:publicAdminRecoveryBlocked===true};
}

async function adminTenantId(db){
 return (await adminAuthPolicy(db))?.tenantId??null;
}

async function adminRecoveryVerified(db){
 return (await adminAuthPolicy(db))?.publicAdminRecoveryBlocked===true;
}

async function verifyAdminIdentity(db,baseAuth,token,{maxAge=8*60*60,env=process.env,now=Math.floor(Date.now()/1000)}={}){
 if(!token)throw failure('Missing Firebase ID token.',401);
 const tenantId=await adminTenantId(db);
 const auth=tenantId?baseAuth.tenantManager().authForTenant(tenantId):baseAuth;
 let caller;
 try{caller=await auth.verifyIdToken(token,true);}
 catch{throw failure('Invalid administrator session. Sign in again.',401);}
 const age=now-Number(caller.auth_time||0);
 if(!Number.isFinite(age)||age<0||age>maxAge)throw failure('Administrator session expired. Sign in again.',401);
 if((caller.firebase?.tenant??null)!==tenantId)throw failure('Wrong administrator authentication realm.',403);
 if(tenantId&&caller.firebase?.sign_in_second_factor!=='totp')
  throw failure('Administrator authenticator verification is required.',403);
 if(!tenantId&&env.ADMIN_MFA_ENFORCED==='true'&&!caller.firebase?.sign_in_second_factor)
  throw failure('Administrator multi-factor authentication is required.',403);
 return {caller,auth,tenantId};
}

async function requireAdminIsolation(db){
 if(!await adminRecoveryVerified(db))throw failure('Wallet access is paused until administrator isolation and recovery protection are verified.',503);
}

module.exports={adminTenantId,adminRecoveryVerified,verifyAdminIdentity,requireAdminIsolation};
