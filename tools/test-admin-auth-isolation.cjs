'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {adminTenantId,verifyAdminIdentity,requireAdminIsolation}=require('../lib/admin-auth');
const {blocksPublicAdminEmail}=require('../functions/admin-recovery-policy');

const tenant='admins-123';
const now=1_800_000_000;
const dbFor=tenantId=>({collection:name=>({doc:id=>({get:async()=>{
 assert.equal(name,'securityConfiguration');assert.equal(id,'adminAuth');
 return {exists:tenantId!==null,data:()=>({tenantId})};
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
 await assert.doesNotReject(requireAdminIsolation(dbFor(tenant)));
});

test('customer password recovery remains available while public admin password and email-link recovery are blocked',()=>{
 for(const emailType of ['PASSWORD_RESET','EMAIL_SIGN_IN']){
  assert.equal(blocksPublicAdminEmail({emailType,resource:`projects/fixture/tenants/${tenant}`},tenant),true);
  assert.equal(blocksPublicAdminEmail({emailType,data:{tenantId:tenant}},tenant),true);
  assert.equal(blocksPublicAdminEmail({emailType,resource:'projects/fixture'},tenant),false);
 }
 assert.equal(blocksPublicAdminEmail({emailType:'VERIFY_EMAIL',data:{tenantId:tenant}},tenant),false);
});
