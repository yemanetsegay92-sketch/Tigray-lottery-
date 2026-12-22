'use strict';
const assert=require('node:assert/strict');
const {verifyStaff}=require('../lib/dan-mart/auth.cjs');
const {authorize,roster}=require('../lib/dan-mart/policy.cjs');
const {test}=require('node:test');
const cfg={administrator:'A',employees:['T','W','I'],assignments:{T:'telegram',W:'whatsapp',I:'imo'},devices:[],active:false,installationAccepted:false,staffOnly:true};
test('Online seats independent of devices only with sales locked',()=>{
 assert.equal(roster(cfg),null);
 assert.equal(authorize(cfg,{uid:'A'}),'administrator');
 for(const uid of cfg.employees)assert.equal(authorize(cfg,{uid}),'employee');
 for(const change of [{active:true},{installationAccepted:true},{staffOnly:false}])assert.throws(()=>roster({...cfg,...change}));
 assert.throws(()=>authorize(cfg,{device:'pc1'}));assert.throws(()=>authorize(cfg,{uid:'outsider'}));
});
test('password tenant, verification, revocation check, audience, age and isolation',async()=>{
 const db={collection:()=>({doc:k=>({get:async()=>({exists:true,data:()=>({tenantId:k==='adminAuth'?'general':'staff',publicAdminRecoveryBlocked:true})})})})};
 const check=patch=>verifyStaff(db,{tenantManager:()=>({authForTenant:id=>({verifyIdToken:async(token,checkRevoked)=>{
   assert.equal(id,'staff');assert(checkRevoked);
   return {uid:'A',email_verified:true,auth_time:Math.floor(Date.now()/1000),firebase:{tenant:'staff',sign_in_provider:'password'},...patch};
 }})})},'fake');
 assert.equal((await check({})).caller.uid,'A');
 for(const patch of [{email_verified:false},{auth_time:0},{firebase:{tenant:'general',sign_in_provider:'password'}},{firebase:{tenant:'staff',sign_in_provider:'custom'}}])await assert.rejects(check(patch));
});