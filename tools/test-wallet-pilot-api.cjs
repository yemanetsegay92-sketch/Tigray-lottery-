'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {createRequire}=require('node:module');
const policy=require('../lib/wallet-runtime-policy');
const filename=require.resolve('../api/customer/create-request');
const realRequire=createRequire(filename);
function harness(email,{verified=true,role=null,isolated=true,attested=true,recoveryBlocked=true,tenant=null}={}){
 const env={VERCEL_ENV:'production',WALLET_PRODUCTION_MUTATIONS_ENABLED:'true',
   WALLET_REGISTRATION_ENABLED:'true',WALLET_AUTH_ISOLATION_VERIFIED:String(attested)};
 const module={exports:{}};
 let writes=0;
 const db={collection:name=>({doc:()=>({get:async()=>name==='securityConfiguration'?
  {exists:isolated,data:()=>({tenantId:'admin-tenant',publicAdminRecoveryBlocked:recoveryBlocked})}:{exists:!!role,data:()=>({role})}})})};
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,exports:module.exports,
  Buffer,console,process:{env},setTimeout,clearTimeout,require:spec=>{
   if(spec==='../telegram/_lib')return {adminDb:()=>db,FieldValue:{}};
   if(spec==='firebase-admin/auth')return {getAuth:()=>({verifyIdToken:async()=>({
    uid:'synthetic-customer',email,email_verified:verified,auth_time:Math.floor(Date.now()/1000),firebase:{tenant}
   })})};
   if(spec==='../../lib/wallet-runtime-policy')return {
    ...policy,assertWalletMutationAllowed:c=>policy.assertWalletMutationAllowed(c,env)
   };
   if(spec==='../../lib/wallet-core')return {registerCustomer:async()=>{writes++;return {balanceSantim:0}}};
   return realRequire(spec);
  }},{filename});
 return {writes:()=>writes,async register(){
  let status,result;
  await module.exports({method:'POST',headers:{authorization:'Bearer synthetic'},
    body:{action:'wallet-register',name:'Synthetic Customer',contactPhone:'0911111111'}},
   {setHeader(){},status(n){status=n;return this},json(x){result=x;return this}});
  return {status,result};
 }};
}
test('wallet registration rejects admin realms and stays closed until isolation and release checks pass',async()=>{
 for(const [options,status] of [[{verified:false},403],[{role:'generalAdmin'},403],[{role:'lotteryAdmin'},403],
  [{tenant:'admin-tenant'},403],[{isolated:false},503],[{attested:false},503],[{recoveryBlocked:false},503]]){
  const trial=harness('customer@example.test',options);assert.equal((await trial.register()).status,status);assert.equal(trial.writes(),0);
 }
 for(const email of ['first@example.test','second@example.test']){
  const allowed=harness(email);const result=await allowed.register();
  assert.equal(result.status,200,JSON.stringify(result.result));assert.equal(result.result.customer.balanceSantim,0);assert.equal(allowed.writes(),1);
 }
});
