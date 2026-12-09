'use strict';

const {createHmac}=require('node:crypto');
const COLLECTION='customerPasswordRecoveryJobs';
const WINDOW_MS=15*60*1000;
const JOB_LIFE_MS=10*60*1000;
const CONTINUE_URL='https://www.tigraylottery.com/account.html';
const ACTION_ORIGIN='https://tigiray-lottery.firebaseapp.com';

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

function validateRecoveryLink(link){
 const url=new URL(link);
 if(url.origin!==ACTION_ORIGIN||url.pathname!=='/__/auth/action'||url.username||url.password||url.hash||
    url.searchParams.has('tenantId')||url.searchParams.get('mode')!=='resetPassword'||
    !url.searchParams.get('oobCode')||url.searchParams.get('continueUrl')!==CONTINUE_URL)
  throw new Error('Unexpected Firebase recovery link.');
}

async function deliverCustomerRecovery(db,job,{getDefaultAuth,sendMail,validateLink=validateRecoveryLink,continueUrl=CONTINUE_URL,now=Date.now()}){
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
  let user;
  try{user=await auth.getUserByEmail(email);}
  catch(error){if(error.code!=='auth/user-not-found')throw error;}
  if(user&&!user.tenantId&&!user.disabled&&normalizedRecoveryEmail(user.email)===email&&
     user.providerData?.some(provider=>provider.providerId==='password')&&
     !(await db.collection('users').doc(user.uid).get()).exists){
   const link=await auth.generatePasswordResetLink(user.email,{url:continueUrl});
   validateLink(link);
   await sendMail(user.email,link,job.id);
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
   text:`Use this link to reset your customer password:\n\n${link}\n\nIf you did not request this email, you can ignore it.`})});
 if(!response.ok)throw new Error('Recovery delivery failed.');
}

module.exports={COLLECTION,normalizedRecoveryEmail,enqueueCustomerRecovery,deliverCustomerRecovery,validateRecoveryLink,sendRecoveryViaResend};
