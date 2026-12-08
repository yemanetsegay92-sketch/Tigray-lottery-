'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {createRequire}=require('node:module');
const policy=require('../lib/wallet-runtime-policy');
const filename=require.resolve('../api/customer/create-request');
const realRequire=createRequire(filename);
function harness(email,verified=true,role=null){
 const env={VERCEL_ENV:'production',WALLET_PRODUCTION_MUTATIONS_ENABLED:'true',
   WALLET_REGISTRATION_ENABLED:'true',WALLET_PILOT_EMAIL:'pilot@example.test'};
 const module={exports:{}};
 let writes=0;
 const db={collection:()=>({doc:()=>({get:async()=>({exists:!!role,data:()=>({role})})})})};
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,exports:module.exports,
  Buffer,console,process:{env},setTimeout,clearTimeout,require:spec=>{
   if(spec==='../telegram/_lib')return {adminDb:()=>db,FieldValue:{}};
   if(spec==='firebase-admin/auth')return {getAuth:()=>({verifyIdToken:async()=>({
    uid:'synthetic-pilot',email,email_verified:verified,auth_time:Math.floor(Date.now()/1000)
   })})};
   if(spec==='../../lib/wallet-runtime-policy')return {
    ...policy,assertWalletMutationAllowed:c=>policy.assertWalletMutationAllowed(c,env),
    assertWalletPilotCustomer:a=>policy.assertWalletPilotCustomer(a,env)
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
test('production wallet registration reaches mutation service only for verified pilot email and non-admin identity',async()=>{
 for(const [email,verified,role] of [['other@example.test',true,null],['pilot@example.test',false,null],['pilot@example.test',true,'generalAdmin'],['pilot@example.test',true,'lotteryAdmin']]){
  const h=harness(email,verified,role);assert.equal((await h.register()).status,403);assert.equal(h.writes(),0);
 }
 const allowed=harness('pilot@example.test');const result=await allowed.register();
 assert.equal(result.status,200,JSON.stringify(result.result));assert.equal(result.result.customer.balanceSantim,0);assert.equal(allowed.writes(),1);
});
