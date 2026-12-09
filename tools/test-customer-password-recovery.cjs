'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {COLLECTION,enqueueCustomerRecovery,deliverCustomerRecovery,validateRecoveryLink,sendRecoveryViaResend}=require('../functions/customer-password-recovery');

const email='customer@example.test';
const now=1_800_000_000_000;
const link='https://tigiray-lottery.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=fixture&continueUrl='+
 encodeURIComponent('https://www.tigraylottery.com/account.html');

function fixture(initial={}){
 const docs=new Map(Object.entries(initial));
 let counter=0;
 const db={collection(name){return {doc(id=`auto-${++counter}`){
  const path=`${name}/${id}`;
  return {path,id,get:async()=>({exists:docs.has(path),data:()=>docs.get(path)}),
   async update(patch){docs.set(path,{...docs.get(path),...patch});}};
 }};},async runTransaction(action){
  const changes=[];
  const result=await action({get:ref=>ref.get(),set:(ref,value)=>changes.push(()=>docs.set(ref.path,value)),
   create:(ref,value)=>changes.push(()=>{assert.equal(docs.has(ref.path),false);docs.set(ref.path,value);}),
   update:(ref,value)=>changes.push(()=>ref.update(value))});
  for(const change of changes)await change();
  return result;
 }};
 return {db,docs};
}

test('anonymous recovery queues without looking up accounts and throttles by email and connection',async()=>{
 const {db,docs}=fixture();
 const input={email,ip:'127.0.0.1',pepper:'test-pepper-with-at-least-32-characters',now};
 await enqueueCustomerRecovery(db,input);
 await enqueueCustomerRecovery(db,{...input,ip:'127.0.0.2'});
 for(let index=0;index<6;index++)await enqueueCustomerRecovery(db,{...input,email:`customer${index}@example.test`});
 assert.equal([...docs.keys()].filter(path=>path.startsWith(COLLECTION+'/')).length,5);
 for(const [path,data] of docs)if(!path.startsWith(COLLECTION+'/')){
  assert.doesNotMatch(path,/customer@example|127\.0\.0/);
  assert.equal(Object.hasOwn(data,'email'),false);
 }
});

test('public route accepts only an email, stays off in Preview and does not query Auth',async()=>{
 const {db,docs}=fixture();
 const deps={
  '../telegram/_lib':{adminDb:()=>db},
  'firebase-admin/auth':{getAuth:()=>assert.fail('Public handler must not query Auth')},
  '../../lib/public-purchase-guard':require('../lib/public-purchase-guard'),
  '../../functions/customer-password-recovery':require('../functions/customer-password-recovery')
 };
 const env={VERCEL_ENV:'production',CUSTOMER_PASSWORD_RECOVERY_ENABLED:'true',
  CUSTOMER_RECOVERY_RATE_LIMIT_PEPPER:'test-pepper-with-at-least-32-characters'};
 const module={exports:{}};
 runInNewContext(readFileSync('api/customer/create-request.js','utf8'),{
  module,process:{env},Buffer,require:specifier=>deps[specifier]||{}
 });
 async function invoke(fields){
  let status,result;
  await module.exports({method:'POST',headers:{'x-forwarded-for':'127.0.0.1'},body:{action:'customer-password-reset',...fields}},
   {setHeader(){},status(code){status=code;return this;},json(value){result=value;return this;}});
  return {status,ok:result.ok};
 }
 assert.deepEqual(await invoke({email,tenantId:'admins'}),{status:400,ok:false});
 assert.deepEqual(await invoke({email,continueUrl:'https://example.test'}),{status:400,ok:false});
 env.VERCEL_ENV='preview';
 assert.deepEqual(await invoke({email}),{status:503,ok:false});
 assert.equal(docs.size,0);
 env.VERCEL_ENV='production';
 assert.deepEqual(await invoke({email}),{status:202,ok:true});
 assert.deepEqual(await invoke({email}),{status:202,ok:true});
 assert.equal([...docs.keys()].filter(path=>path.startsWith(COLLECTION+'/')).length,1);
});

test('only eligible default-realm customers get a one-time link; jobs are claimed once and scrubbed',async()=>{
 for(const options of [{},{isAdmin:true},{tenantId:'admins'},{disabled:true},{unknown:true},{noPassword:true},{unsafe:true},{expired:true}]){
  const initial={[COLLECTION+'/job']:{state:'queued',email,expiresAt:{toMillis:()=>options.expired?now-1:now+1000}}};
  if(options.isAdmin)initial['users/uid']={role:'lotteryAdmin'};
  const {db,docs}=fixture(initial),job=db.collection(COLLECTION).doc('job');
  const produced=[],sent=[];
  const services={now,getDefaultAuth:()=>({
   getUserByEmail:async address=>{
    assert.equal(address,email);
    if(options.unknown)throw Object.assign(new Error('missing'),{code:'auth/user-not-found'});
    return {uid:'uid',email,tenantId:options.tenantId,disabled:options.disabled,
     providerData:options.noPassword?[]:[{providerId:'password'}]};
   },generatePasswordResetLink:async(address,settings)=>{
    produced.push([address,settings.url]);
    return options.unsafe?link+'&tenantId=admins':link;
   }
  }),sendMail:async(...args)=>sent.push(args)};
  await deliverCustomerRecovery(db,job,services);
  await deliverCustomerRecovery(db,job,services);
  const eligible=!Object.keys(options).length;
  assert.equal(produced.length,eligible||options.unsafe?1:0);
  assert.deepEqual(sent,eligible?[[email,link,'job']]:[]);
  assert.deepEqual(docs.get(job.path),{...initial[job.path],email:null,state:eligible?'sent':options.unsafe?'failed':'discarded'});
 }
});

test('trusted link origin and provider destination are fixed, with no redirect or raw provider body',async()=>{
 assert.doesNotThrow(()=>validateRecoveryLink(link));
 for(const bad of [link.replace('firebaseapp.com','example.test'),link.replace('resetPassword','signIn'),link+'&tenantId=admins'])
  assert.throws(()=>validateRecoveryLink(bad),/Unexpected Firebase recovery link/);
 await sendRecoveryViaResend(email,link,'job',{key:'fake',from:'recover@example.test',fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'error');
  assert.equal(options.headers['Idempotency-Key'],'customer-reset-job');
  const message=JSON.parse(options.body);
  assert.deepEqual(message.to,[email]);assert.match(message.text,/oobCode=fixture/);
  return {ok:true};
 }});
});
