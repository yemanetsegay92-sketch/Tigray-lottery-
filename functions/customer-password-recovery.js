'use strict';

const {createHmac}=require('node:crypto');
const {RESET_PATH,issueRecoveryToken}=require('./customer-recovery-token');
const COLLECTION='customerPasswordRecoveryJobs';
const WINDOW_MS=15*60*1000;
const JOB_LIFE_MS=10*60*1000;
const RECOVERY_ORIGIN='https://www.tigraylottery.com';

function normalizedRecoveryEmail(value){
 if(typeof value!=='string')return '';
 const email=value.trim().toLowerCase();
 return email.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email)?email:'';
}

async function enqueueCustomerRecovery(db,{email,ip,pepper,now=Date.now()}){
 const window=Math.floor(now/WINDOW_MS);
 const counters=[['ip',ip,5],['email',email,1],['global','all',100]].map(([scope,value,limit])=>{
  const id=createHmac('sha256',pepper).update(`customer-recovery:v1:${window}:${scope}:${value}`).digest('hex');
  return {ref:db.collection('customerPasswordRecoveryLimits').doc(id),limit};
 });
 const job=db.collection(COLLECTION).doc();
 await db.runTransaction(async transaction=>{
  const counts=await Promise.all(counters.map(async ({ref})=>{
   const snapshot=await transaction.get(ref);
   return snapshot.exists?snapshot.data().count:0;
  }));
  if(counts.some((count,index)=>!Number.isInteger(count)||count<0||count>=counters[index].limit))return;
  counters.forEach(({ref},index)=>transaction.set(ref,{count:counts[index]+1,expiresAt:new Date((window+2)*WINDOW_MS)}));
  transaction.create(job,{state:'queued',email,expiresAt:new Date(now+JOB_LIFE_MS)});
 });
}

async function reserveRedemption(db,{ip,pepper,now=Date.now()}){
 const window=Math.floor(now/WINDOW_MS);
 const id=createHmac('sha256',pepper).update(`customer-recovery:v1:redeem:${window}:${ip}`).digest('hex');
 const ref=db.collection('customerPasswordRecoveryLimits').doc(id);
 return db.runTransaction(async transaction=>{
  const snapshot=await transaction.get(ref),count=snapshot.exists?snapshot.data().count:0;
  if(!Number.isInteger(count)||count<0||count>=15)return false;
  transaction.set(ref,{count:count+1,expiresAt:new Date((window+2)*WINDOW_MS)});
  return true;
 });
}

async function deliverCustomerRecovery(db,job,{getDefaultAuth,sendMail,origin=RECOVERY_ORIGIN,now=Date.now()}){
 const email=await db.runTransaction(async transaction=>{
  const snapshot=await transaction.get(job),data=snapshot.data();
  if(data?.state!=='queued')return '';
  const address=normalizedRecoveryEmail(data.email);
  const active=address&&data.expiresAt?.toMillis?.()>now;
  transaction.update(job,{email:null,state:active?'claimed':'discarded'});
  return active?address:'';
 });
 if(!email)return;
 let state='discarded';
 try{
  const auth=getDefaultAuth();
  if(auth.tenantId!=null)throw new Error('Recovery requires the default Auth realm.');
  let user;
  try{user=await auth.getUserByEmail(email);}
  catch(error){if(error.code!=='auth/user-not-found')throw error;}
  const token=normalizedRecoveryEmail(user?.email)===email?await issueRecoveryToken(db,user,{now:()=>now}):null;
  if(token){
   const url=new URL(RESET_PATH,origin);
   url.hash=new URLSearchParams({token}).toString();
   await sendMail(user.email,url.href,job.id);
   state='sent';
  }
 }catch{state='failed';}
 await job.update({state});
}

async function sendRecoveryViaResend(email,link,id,{key,from,fetchImpl=fetch}){
 if(!key||!normalizedRecoveryEmail(from))throw new Error('Recovery delivery is not configured.');
 const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${key}`,'content-type':'application/json','Idempotency-Key':`customer-reset-${id}`},
  body:JSON.stringify({from,to:[email],subject:'Reset your Tigray Lottery customer password',
   text:`Use this one-time link to reset your customer password within 10 minutes:\n\n${link}\n\nIf you did not request this email, you can ignore it.`})});
 if(!response.ok)throw new Error('Recovery delivery failed.');
}

module.exports={COLLECTION,normalizedRecoveryEmail,enqueueCustomerRecovery,reserveRedemption,deliverCustomerRecovery,sendRecoveryViaResend};
