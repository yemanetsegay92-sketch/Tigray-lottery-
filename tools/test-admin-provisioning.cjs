'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {provisionLotteryAdmin}=require('../lib/admin-provisioning');
const {inspectCutover}=require('./admin-cutover-preflight.cjs');

const input={email:' New.Admin@example.test ',password:'synthetic-long-password',displayName:'New Admin',lotteryId:'lottery-1'};
function fixture({role='generalAdmin',roleAfterCreate=role,lottery={name:'Synthetic'},customer=false,enableFails=false,duplicate=false}={}){
 const events=[],documents=new Map();
 const snap=data=>({exists:data!==undefined,data:()=>data});
 const source=path=>path==='users/general'?{role:events.includes('create-disabled')?roleAfterCreate:role}:path==='lotteries/lottery-1'?lottery:
  customer&&path.startsWith('customerProfiles/')?{name:'Existing customer'}:undefined;
 const db={collection:name=>({doc:(id='auto-audit')=>({path:name+'/'+id,get:async()=>snap(source(name+'/'+id))})}),
  async runTransaction(callback){
   const writes=[];
   await callback({get:reference=>reference.get(),create:(reference,value)=>writes.push([reference.path,value])});
   writes.forEach(([key,value])=>documents.set(key,value));events.push('commit');
  }};
 let disabled=true;
 const auth={async createUser(user){
  events.push('create-disabled');
  assert.equal(user.disabled,true);assert.equal(user.emailVerified,false);
  assert.equal(user.email,'new.admin@example.test');
  if(duplicate)throw Object.assign(new Error('fixture'),{code:'auth/email-already-exists'});
 },async updateUser(uid,patch){
  assert.ok(documents.has('users/'+uid));assert.deepEqual(patch,{disabled:false});
  if(enableFails)throw new Error('fixture');
  disabled=false;events.push('enable');
 }};
 return {db,auth,events,documents,disabled:()=>disabled};
}

test('provisioning commits a Lottery Admin, its first lottery and audit before enabling sign-in',async()=>{
 const env=fixture();
 const {uid}=await provisionLotteryAdmin(env.db,env.auth,'general',input);
 assert.deepEqual(env.events,['create-disabled','commit','enable']);
 assert.equal(env.documents.size,2);
 const profile=env.documents.get('users/'+uid);
 assert.equal(profile.role,'lotteryAdmin');assert.deepEqual(profile.lotteryIds,['lottery-1']);
 assert.equal(Object.hasOwn(profile,'password'),false);
 assert.equal(env.documents.get('auditLogs/auto-audit').targetUserId,uid);
});

test('role changes, customer overlap and activation errors never enable an incomplete account',async()=>{
 for(const options of [{roleAfterCreate:'lotteryAdmin'},{customer:true},{enableFails:true}]){
  const env=fixture(options);
  await assert.rejects(provisionLotteryAdmin(env.db,env.auth,'general',input),{statusCode:503});
  assert.equal(env.disabled(),true);assert.equal(env.events.includes('enable'),false);
  assert.equal(env.documents.size,options.enableFails?2:0);
 }
});

test('invalid lottery, short password and already registered tenant email are rejected',async()=>{
 const denied=fixture({role:'lotteryAdmin'});
 await assert.rejects(provisionLotteryAdmin(denied.db,denied.auth,'general',input),{statusCode:403});
 assert.deepEqual(denied.events,[]);
 const badLottery=fixture({lottery:{cleanupInProgress:true}});
 await assert.rejects(provisionLotteryAdmin(badLottery.db,badLottery.auth,'general',input),{statusCode:409});
 assert.deepEqual(badLottery.events,[]);
 const shortPassword=fixture();
 await assert.rejects(provisionLotteryAdmin(shortPassword.db,shortPassword.auth,'general',{...input,password:'too short'}),{statusCode:400});
 assert.deepEqual(shortPassword.events,[]);
 const duplicate=fixture({duplicate:true});
 await assert.rejects(provisionLotteryAdmin(duplicate.db,duplicate.auth,'general',input),{statusCode:409});
 assert.equal(duplicate.documents.size,0);
});

test('preflight is read-only and reports customer overlaps and tenant UID collisions without private data',async()=>{
 const roster=[['general-1','generalAdmin',[]],['general-2','generalAdmin',[]],['lottery-admin','lotteryAdmin',['lottery-1']]];
 const db={collection(name){
  return {
   where(field){return name==='users'?
    {get:async()=>({docs:roster.map(([id,role,lotteryIds])=>({id,data:()=>({role,lotteryIds,email:id+'@example.test'})}))})}:
    {limit:()=>({get:async()=>({empty:name!=='walletLedger'})})};},
   doc:()=>({get:async()=>({exists:name==='lotteries'})})
  };
 }};
 const defaultAuth={getUser:async uid=>({uid,email:uid+'@example.test',emailVerified:true})};
 const tenantAuth={getUser:async uid=>({uid,email:uid+'@example.test'}),getUserByEmail:async()=>({uid:'different-uid'})};
 const result=await inspectCutover(db,defaultAuth,tenantAuth);
 assert.equal(result.generalAdmins,2);assert.equal(result.lotteryAdmins,1);assert.equal(result.assignments,1);
 assert.equal(result.readyToStage,0);assert.equal(result.blockers.customerOrPaymentOverlap,3);
 assert.equal(result.blockers.tenantIdentityCollision,3);
 assert.doesNotMatch(JSON.stringify(result),/example\.test|general-1|different-uid/);
});
