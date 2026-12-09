'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {COLLECTION,enqueueCustomerRecovery,deliverCustomerRecovery,sendRecoveryViaResend}=require('../functions/customer-password-recovery');
const tokens=require('../functions/customer-recovery-token');
const {RESET_STATE,RESET_TOKENS,issueRecoveryToken,redeemRecoveryToken,recoverySessionAllowed}=tokens;

const email='customer@example.test';
const now=1_800_000_000_000;
const link='https://www.tigraylottery.com/customer-password-reset.html#token=fixture';
const eligibleUser={uid:'uid',email,disabled:false,emailVerified:true,metadata:{creationTime:'fixture-created'},
 tokensValidAfterTime:'fixture-version',providerData:[{providerId:'password'}]};

function fixture(initial={}){
 const docs=new Map(Object.entries(initial));
 let counter=0,previous=Promise.resolve();
 const stored=record=>Object.fromEntries(Object.entries(record).map(([key,value])=>[key,value instanceof Date?{toMillis:()=>value.getTime()}:value]));
 const db={collection(name){return {doc(id=`auto-${++counter}`){
  const path=`${name}/${id}`;
  return {path,id,get:async()=>({exists:docs.has(path),data:()=>docs.get(path)}),
   async update(patch){docs.set(path,{...docs.get(path),...patch});}};
 }};},runTransaction(action){
  const next=previous.then(async()=>{
  const changes=[];
  const result=await action({get:ref=>ref.get(),set:(ref,value,options)=>changes.push(()=>docs.set(ref.path,{
    ...(options?.merge?docs.get(ref.path):{}),...stored(value)
   })),create:(ref,value)=>changes.push(()=>{assert.equal(docs.has(ref.path),false);docs.set(ref.path,stored(value));}),
   update:(ref,value)=>changes.push(()=>ref.update(value))});
  for(const change of changes)await change();
  return result;
  });
  previous=next.catch(()=>{});return next;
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
  '../../functions/customer-password-recovery':require('../functions/customer-password-recovery'),
  '../../functions/customer-recovery-token':tokens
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

test('only eligible verified default-realm customers get an app link; jobs store no raw token',async()=>{
 for(const options of [{},{isAdmin:true},{tenantId:'admins'},{disabled:true},{unknown:true},{noPassword:true},{unverified:true},{expired:true}]){
  const initial={[COLLECTION+'/job']:{state:'queued',email,expiresAt:{toMillis:()=>options.expired?now-1:now+1000}}};
  if(options.isAdmin)initial['users/uid']={role:'lotteryAdmin'};
  const {db,docs}=fixture(initial),job=db.collection(COLLECTION).doc('job');
  const sent=[];
  const services={now,getDefaultAuth:()=>({
   getUserByEmail:async address=>{
    assert.equal(address,email);
    if(options.unknown)throw Object.assign(new Error('missing'),{code:'auth/user-not-found'});
    return {...eligibleUser,tenantId:options.tenantId,disabled:!!options.disabled,emailVerified:!options.unverified,
     providerData:options.noPassword?[]:eligibleUser.providerData};
   }
  }),sendMail:async(...args)=>sent.push(args)};
  await deliverCustomerRecovery(db,job,services);
  await deliverCustomerRecovery(db,job,services);
  const eligible=!Object.keys(options).length;
  assert.equal(sent.length,eligible?1:0);
  if(eligible){
   const [address,url,id]=sent[0];
   assert.equal(address,email);assert.equal(id,'job');
   assert.match(url,/^https:\/\/www\.tigraylottery\.com\/customer-password-reset\.html#token=[A-Za-z0-9_-]{43}$/);
   const token=new URLSearchParams(new URL(url).hash.slice(1)).get('token');
   assert.equal(JSON.stringify([...docs]).includes(token),false);
   assert.ok([...docs.keys()].some(path=>new RegExp(`^${RESET_TOKENS}/[a-f0-9]{64}$`).test(path)));
  }
  assert.deepEqual(docs.get(job.path),{...initial[job.path],email:null,state:eligible?'sent':'discarded'});
 }
});

test('provider destination is fixed, with no redirect or raw provider body',async()=>{
 await sendRecoveryViaResend(email,link,'job',{key:'fake',from:'recover@example.test',fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'error');
  assert.equal(options.headers['Idempotency-Key'],'customer-reset-job');
  const message=JSON.parse(options.body);
  assert.deepEqual(message.to,[email]);assert.match(message.text,/#token=fixture/);
  return {ok:true};
 }});
});

function redemptionAuth(){
 let user={...eligibleUser};
 const calls=[];
 return {calls,auth:{getUser:async()=>({...user}),updateUser:async(uid,patch)=>{
  assert.equal(uid,eligibleUser.uid);
  calls.push(patch);user={...user,...patch};
  return {...user};
 },revokeRefreshTokens:async uid=>{assert.equal(uid,eligibleUser.uid);calls.push('revoke');}},
 read:()=>({...user}),alter:patch=>{user={...user,...patch};}};
}

test('competing attempts only rotate once and an already-used token is rejected',async()=>{
 const {db,docs}=fixture(),{calls,auth}=redemptionAuth();
 const token=await issueRecoveryToken(db,eligibleUser,{now:()=>now});
 const input={token,password:'new-password-123',now:()=>now,wait:async()=>{}};
 const results=await Promise.all([redeemRecoveryToken(db,auth,input),redeemRecoveryToken(db,auth,input)]);
 assert.equal(results.filter(Boolean).length,1);
 assert.equal(await redeemRecoveryToken(db,auth,input),false);
 assert.deepEqual(calls,[{disabled:true},{password:input.password},'revoke',{disabled:false}]);
 const state=docs.get(`${RESET_STATE}/uid`);
 assert.equal(recoverySessionAllowed(state,now/1000),false);
 assert.equal(recoverySessionAllowed(state,now/1000+1),true);
 assert.equal(JSON.stringify([...docs]).includes(input.password),false);
});

test('a replaced link, expired link, reassigned email or UID, admin, or tenant never changes a password',async()=>{
 for(const variant of ['replaced','expired','email','uid','created','version','unverified','tenant','admin','disabled']){
  const {db,docs}=fixture(),{calls,auth,alter}=redemptionAuth();
  const token=await issueRecoveryToken(db,eligibleUser,{now:()=>now});
  if(variant==='replaced')await issueRecoveryToken(db,eligibleUser,{now:()=>now});
  if(variant==='email')alter({email:'changed@example.test'});
  if(variant==='uid')alter({uid:'other-uid'});
  if(variant==='created')alter({metadata:{creationTime:'different-account'}});
  if(variant==='version')alter({tokensValidAfterTime:'after-issuance'});
  if(variant==='unverified')alter({emailVerified:false});
  if(variant==='tenant')alter({tenantId:'admins'});
  if(variant==='disabled')alter({disabled:true});
  if(variant==='admin')docs.set('users/uid',{role:'generalAdmin'});
  const input={token,password:'new-password-123',now:()=>variant==='expired'?now+10*60000:now};
  assert.equal(await redeemRecoveryToken(db,auth,input),false,variant);
  assert.deepEqual(calls,[],variant);
 }
});

test('a change while applying the disable fence is caught before password rotation',async()=>{
 const {db,docs}=fixture(),{auth,calls,alter,read}=redemptionAuth();
 const token=await issueRecoveryToken(db,eligibleUser,{now:()=>now});
 const update=auth.updateUser;
 auth.updateUser=async(uid,patch)=>{
  const updated=await update(uid,patch);
  if(patch.disabled===true)alter({email:'changed@example.test'});
  return updated;
 };
 assert.equal(await redeemRecoveryToken(db,auth,{token,password:'new-password-123',now:()=>now}),false);
 assert.deepEqual(calls,[{disabled:true}]);assert.equal(read().disabled,true);
 const state=docs.get(`${RESET_STATE}/uid`);
 assert.equal(state.status,'needsReview');assert.equal(recoverySessionAllowed(state,now/1000),false);
});
