'use strict';

const {createHash,randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const RESET_STATE='customerPasswordRecoveryState';
const RESET_TOKENS='customerPasswordRecoveryTokens';
const RESET_PATH='/customer-password-reset.html';
const TOKEN_LIFETIME_MS=10*60*1000;
const locked=state=>state?.status==='redeeming'||state?.status==='needsReview';
const digest=token=>createHash('sha256').update(token).digest('hex');

function customerBinding(user){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(user?.uid||'')||user.tenantId!=null||user.emailVerified!==true||!user.email||
    !user.metadata?.creationTime||!user.providerData?.some(provider=>provider.providerId==='password'))return null;
 return {uid:user.uid,email:user.email,createdAt:user.metadata.creationTime,version:user.tokensValidAfterTime||null};
}

function matches(user,binding,disabled,{checkVersion=false}={}){
 const current=customerBinding(user);
 return !!current&&user.disabled===disabled&&current.uid===binding.uid&&current.email===binding.email&&
  current.createdAt===binding.createdAt&&(!checkVersion||current.version===binding.version);
}

function recoverySessionAllowed(state,authTime){
 return !locked(state)&&(!state?.revokedAtSeconds||authTime>state.revokedAtSeconds);
}

function validRecoveryToken(token){return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token);}
function validNewPassword(password){
 return typeof password==='string'&&password.length>=12&&password.length<=128&&Buffer.byteLength(password)<=256;
}

async function issueRecoveryToken(db,user,{now=Date.now}={}){
 const binding=customerBinding(user);
 if(!binding||user.disabled!==false)return null;
 const token=randomBytes(32).toString('base64url');
 const tokenId=digest(token),state=db.collection(RESET_STATE).doc(binding.uid);
 return db.runTransaction(async transaction=>{
  const [admin,current]=await Promise.all([
   transaction.get(db.collection('users').doc(binding.uid)),transaction.get(state)
  ]);
  if(admin.exists||locked(current.data()))return null;
  transaction.create(db.collection(RESET_TOKENS).doc(tokenId),{
   ...binding,expiresAt:new Date(now()+TOKEN_LIFETIME_MS),used:false
  });
  transaction.set(state,{status:'ready',activeHash:tokenId},{merge:true});
  return token;
 });
}

async function redeemRecoveryToken(db,auth,{token,password,now=Date.now,wait=delay}){
 if(!validRecoveryToken(token)||!validNewPassword(password)||auth.tenantId!=null)return false;
 const tokenId=digest(token),tokenRef=db.collection(RESET_TOKENS).doc(tokenId);
 const binding=await db.runTransaction(async transaction=>{
  const data=(await transaction.get(tokenRef)).data();
  if(!data?.uid||data.used!==false||!(data.expiresAt?.toMillis?.()>now()))return null;
  const stateRef=db.collection(RESET_STATE).doc(data.uid);
  const [state,admin]=await Promise.all([transaction.get(stateRef),transaction.get(db.collection('users').doc(data.uid))]);
  if(admin.exists||state.data()?.status!=='ready'||state.data()?.activeHash!==tokenId)return null;
  transaction.update(tokenRef,{used:true});
  transaction.update(stateRef,{status:'redeeming'});
  return data;
 });
 if(!binding)return false;

 const {uid}=binding,state=db.collection(RESET_STATE).doc(uid),admin=db.collection('users').doc(uid);
 async function stillEligible(disabled,checkVersion){
  const [user,profile]=await Promise.all([auth.getUser(uid),admin.get()]);
  return !profile.exists&&matches(user,binding,disabled,{checkVersion});
 }
 let disableAttempted=false;
 try{
  if(!await stillEligible(false,true)){
   await state.update({status:'idle',activeHash:null});
   return false;
  }
  disableAttempted=true;
  await auth.updateUser(uid,{disabled:true});
  if(!await stillEligible(true,false))throw new Error('Customer changed during recovery.');
  await auth.updateUser(uid,{password});
  await auth.revokeRefreshTokens(uid);
  const cutoff=now();
  await state.update({revokedAtSeconds:Math.floor(cutoff/1000)});
  await wait(Math.max(0,(Math.floor(cutoff/1000)+1)*1000-now()));
  if(!await stillEligible(true,false))throw new Error('Customer changed during recovery.');
  await auth.updateUser(uid,{disabled:false});
  await state.update({status:'idle',activeHash:null});
  return true;
 }catch{
  await state.update({status:disableAttempted?'needsReview':'idle',activeHash:null});
  return false;
 }
}

module.exports={RESET_STATE,RESET_TOKENS,RESET_PATH,recoverySessionAllowed,validRecoveryToken,validNewPassword,issueRecoveryToken,redeemRecoveryToken};
