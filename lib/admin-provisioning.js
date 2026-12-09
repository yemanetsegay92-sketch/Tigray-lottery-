'use strict';

const {randomUUID}=require('node:crypto');
const fail=(message,statusCode)=>Object.assign(new Error(message),{statusCode});

function validateLottery(snapshot){
 if(!snapshot.exists||snapshot.data()?.cleanupInProgress===true)
  throw fail('Select an existing lottery that is not being cleaned up.',409);
}
function requireGeneral(snapshot){
 if(!snapshot.exists||snapshot.data()?.role!=='generalAdmin')throw fail('General Admin access is required.',403);
}

async function provisionLotteryAdmin(db,tenantAuth,actorUid,input){
 const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
 const password=typeof input.password==='string'?input.password:'';
 const displayName=typeof input.displayName==='string'?input.displayName.trim():'';
 const lotteryId=input.lotteryId;
 if(email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/).test(email)||password.length<16||password.length>128||
    !displayName||displayName.length>120||typeof lotteryId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(lotteryId))
  throw fail('Provide a valid email, name, lottery, and temporary password of 16–128 characters.',400);

 const users=db.collection('users');
 const actor=users.doc(actorUid),lottery=db.collection('lotteries').doc(lotteryId);
 const [actorSnapshot,lotterySnapshot]=await Promise.all([actor.get(),lottery.get()]);
 requireGeneral(actorSnapshot);
 validateLottery(lotterySnapshot);
 const uid=randomUUID();
 try{await tenantAuth.createUser({uid,email,password,displayName,emailVerified:false,disabled:true});}
 catch(error){
  if(error.code==='auth/email-already-exists')throw fail('This email is already registered in the admin tenant. Use the existing user or contact an operator.',409);
  throw error;
 }

 try{
  await db.runTransaction(async transaction=>{
   const profile=users.doc(uid);
   const [currentActor,currentLottery,customer,wallet]=await Promise.all([
    transaction.get(actor),transaction.get(lottery),transaction.get(db.collection('customerProfiles').doc(uid)),
    transaction.get(db.collection('walletAccounts').doc('tigray-lottery_'+uid))
   ]);
   requireGeneral(currentActor);
   validateLottery(currentLottery);
   if(customer.exists||wallet.exists)throw fail('Administrator UID conflicts with a customer record.',409);
   const createdAt=new Date();
   transaction.create(profile,{role:'lotteryAdmin',lotteryIds:[lotteryId],displayName,email,createdAt});
   transaction.create(db.collection('auditLogs').doc(),{action:'createLotteryAdmin',adminId:actorUid,targetUserId:uid,lotteryId,createdAt});
  });
  await tenantAuth.updateUser(uid,{disabled:false});
 }catch{
  throw fail('Provisioning needs operator reconciliation. Check the disabled tenant account and audit before retrying.',503);
 }
 return {uid};
}

module.exports={provisionLotteryAdmin};
