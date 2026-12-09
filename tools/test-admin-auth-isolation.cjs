'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {adminTenantId,verifyAdminIdentity,requireAdminIsolation}=require('../lib/admin-auth');
const {adminRecoveryEmailDecision,blocksPublicAdminEmail}=require('../functions/admin-recovery-policy');

const tenant='admins-123';
const now=1_800_000_000;
const dbFor=(tenantId,publicAdminRecoveryBlocked)=>({collection:name=>({doc:id=>({get:async()=>{
 assert.equal(name,'securityConfiguration');assert.equal(id,'adminAuth');
 return {exists:tenantId!==null,data:()=>({tenantId,publicAdminRecoveryBlocked})};
}})})});

test('administrator sessions require the tenant verifier, revocation check, TOTP, and fresh authentication',async()=>{
 const caller={uid:'same-preserved-uid',auth_time:now,firebase:{tenant,sign_in_second_factor:'totp'}};
 const verifier={verifyIdToken:async(token,revocation)=>{
  assert.equal(revocation,true);
  if(token==='revoked')throw new Error('revoked');
  return caller;
 }};
 const base={verifyIdToken:()=>assert.fail('must not use project-level verification'),
  tenantManager:()=>({authForTenant:target=>{assert.equal(target,tenant);return verifier;}})};
 assert.equal((await verifyAdminIdentity(dbFor(tenant),base,'approved',{now})).caller.uid,caller.uid);
 await assert.rejects(verifyAdminIdentity(dbFor(tenant),base,'revoked',{now}),{statusCode:401});
 await assert.rejects(verifyAdminIdentity(dbFor(tenant),base,'approved',{now:now+901,maxAge:900}),{statusCode:401});
 for(const factor of [undefined,'phone']){
  caller.firebase.sign_in_second_factor=factor;
  await assert.rejects(verifyAdminIdentity(dbFor(tenant),base,'approved',{now}),{statusCode:403});
 }
 caller.firebase={sign_in_second_factor:'totp'};
 await assert.rejects(verifyAdminIdentity(dbFor(tenant),base,'approved',{now}),{statusCode:403});
});

test('release cannot use the legacy or malformed Auth policy',async()=>{
 assert.equal(await adminTenantId(dbFor(null)),null);
 await assert.rejects(requireAdminIsolation(dbFor(null)),{statusCode:503});
 await assert.rejects(requireAdminIsolation(dbFor('wrong/type')),{statusCode:503});
 await assert.rejects(requireAdminIsolation(dbFor(tenant)),{statusCode:503});
 await assert.rejects(requireAdminIsolation(dbFor(tenant,'true')),{statusCode:503});
 await assert.doesNotReject(requireAdminIsolation(dbFor(tenant,true)));
});

test('email hook blocks only recovery explicitly scoped by the signed SDK event resource',()=>{
 for(const emailType of ['PASSWORD_RESET','EMAIL_SIGN_IN']){
  assert.equal(blocksPublicAdminEmail({emailType,resource:{name:`projects/fixture/tenants/${tenant}`}},tenant),true);
  assert.equal(blocksPublicAdminEmail({emailType,resource:{name:`projects/fixture/tenants/other`}},tenant),false);
  const projectOnly={emailType,resource:{name:'projects/fixture'},authType:'UNAUTHENTICATED'};
  assert.equal(adminRecoveryEmailDecision(projectOnly,tenant),'unattributed');
  assert.equal(blocksPublicAdminEmail(projectOnly,tenant),false);
  assert.equal(blocksPublicAdminEmail({...projectOnly,data:{tenantId:tenant},tenantId:tenant},tenant),false);
 }
 assert.equal(blocksPublicAdminEmail({emailType:'VERIFY_EMAIL',resource:{name:`projects/fixture/tenants/${tenant}`}},tenant),false);
});

test('supervised password recovery is MFA-gated, tenant-scoped, and leaves the backup factor intact',async()=>{
 const changes=[];
 const profiles={operator:{role:'generalAdmin'},target:{role:'lotteryAdmin',displayName:'Synthetic Admin'}};
 const db={collection:name=>({doc:id=>({get:async()=>name==='securityConfiguration'?
  {exists:true,data:()=>({tenantId:tenant})}:{exists:!!profiles[id],data:()=>profiles[id]}}),
  add:async event=>changes.push(['audit',event.action,event.targetUserId])})};
 const scoped={verifyIdToken:async token=>({uid:'operator',auth_time:Math.floor(Date.now()/1000),
  firebase:{tenant,sign_in_second_factor:token==='with-factor'?'totp':undefined}}),
  getUserByEmail:async()=>({uid:'target',multiFactor:{enrolledFactors:['backup']}}),
  updateUser:async(uid,patch)=>changes.push(['update',uid,Object.keys(patch).join(',')]),
  revokeRefreshTokens:async uid=>changes.push(['revoke',uid])};
 const base=new Proxy({tenantManager:()=>({authForTenant:id=>{assert.equal(id,tenant);return scoped;}})},
  {get(target,key){assert.equal(key,'tenantManager');return target[key];}});
 const module={exports:{}};
 runInNewContext(readFileSync('api/admin/reset-password.js','utf8'),{module,console:{error(){}},require:specifier=>({
  '../telegram/_lib':{adminDb:()=>db},'firebase-admin/auth':{getAuth:()=>base},
  '../../lib/admin-auth':{verifyAdminIdentity}
 }[specifier])});
 async function reset(token){
  let status;
  await module.exports({method:'POST',headers:{authorization:'Bearer '+token},
   body:{email:'admin@example.test',password:'synthetic-password-example'}},
   {status(code){status=code;return this;},json(){return this;}});
  return status;
 }
 assert.equal(await reset('no-factor'),403);
 assert.deepEqual(changes,[]);
 assert.equal(await reset('with-factor'),200);
 assert.deepEqual(changes,[['update','target','password'],['revoke','target'],['audit','resetLotteryAdminPassword','target']]);
});
