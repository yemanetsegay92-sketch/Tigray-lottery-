'use strict';

const {readFileSync}=require('node:fs');
const {isHistoricalWalletReview,isReviewedHistoricalWallet}=require('./historical-admin-wallet.cjs');

const projectId='tigiray-lottery';
const normalizeEmail=value=>String(value||'').trim().toLowerCase();

async function optionalUser(find){
 try{return await find();}
 catch(error){if(error.code==='auth/user-not-found')return null;throw error;}
}

async function inspectCutover(db,defaultAuth,tenantAuth,historicalReview=null){
 const directory=await db.collection('users').where('role','in',['generalAdmin','lotteryAdmin']).get();
 const summary={generalAdmins:0,lotteryAdmins:0,assignments:0,readyToStage:0,matchingTenantUsers:0,blockers:{}};
 const blocker=name=>{summary.blockers[name]=(summary.blockers[name]||0)+1;};
 if(historicalReview)summary.reviewedHistoricalWallets=0;
 for(const document of directory.docs){
  const uid=document.id,profile=document.data(),lotteryIds=profile.lotteryIds;
  if(profile.role==='generalAdmin')summary.generalAdmins++;
  else summary.lotteryAdmins++;
  if(Array.isArray(lotteryIds))summary.assignments+=lotteryIds.length;
  const legacy=await optionalUser(()=>defaultAuth.getUser(uid));
  const email=normalizeEmail(legacy?.email);
  const blockersBefore=Object.values(summary.blockers).reduce((sum,count)=>sum+count,0);
  if(!legacy||!email||email!==normalizeEmail(profile.email)||!legacy.emailVerified)blocker('verifyAdministratorEmailAndUID');
  if(legacy?.disabled)blocker('reviewDisabledLegacyAdministrator');
  if(profile.role==='lotteryAdmin'){
   if(!Array.isArray(lotteryIds)||!lotteryIds.length||lotteryIds.some(id=>typeof id!=='string'||!id||id.includes('/')))
    blocker('reviewLotteryAssignment');
   else for(const id of new Set(lotteryIds))if(!(await db.collection('lotteries').doc(id).get()).exists)blocker('missingAssignedLottery');
  }
  const [customer,...history]=await Promise.all([
   db.collection('customerProfiles').doc(uid).get(),
   ...['walletAccounts','walletLedger','depositRequests','ticketRequests'].map(name=>db.collection(name).where('uid','==',uid).limit(1).get())
  ]);
  if(customer.exists||history.some(snapshot=>!snapshot.empty)){
   if(profile.role==='generalAdmin'&&historicalReview?.uid===uid&&await isReviewedHistoricalWallet(db,uid,historicalReview))
    summary.reviewedHistoricalWallets++;
   else blocker('customerOrPaymentOverlap');
  }
  if(tenantAuth&&email){
   const [byUid,byEmail]=await Promise.all([
    optionalUser(()=>tenantAuth.getUser(uid)),optionalUser(()=>tenantAuth.getUserByEmail(email))
   ]);
   if((byUid&&normalizeEmail(byUid.email)!==email)||(byEmail&&byEmail.uid!==uid))blocker('tenantIdentityCollision');
   else if(byUid&&byEmail?.uid===uid)summary.matchingTenantUsers++;
  }
  if(Object.values(summary.blockers).reduce((sum,count)=>sum+count,0)===blockersBefore)summary.readyToStage++;
 }
 if(historicalReview&&!summary.reviewedHistoricalWallets)blocker('historicalWalletReviewDidNotMatch');
 if(summary.generalAdmins<2)blocker('needTwoGeneralAdministratorsForRecovery');
 return summary;
}

async function main(){
 const args=process.argv.slice(2);
 const tenantId=args[0]&&!args[0].startsWith('--')?args.shift():null;
 if((tenantId&&!/^[A-Za-z0-9-]{1,128}$/.test(tenantId))||
  (args.length&&(args.length!==2||args[0]!=='--historical-wallet-review')))throw new Error('invalid-arguments');
 let historicalReview=null;
 if(args.length){
  historicalReview=JSON.parse(readFileSync(args[1],'utf8'));
  if(!isHistoricalWalletReview(historicalReview))throw new Error('invalid-historical-wallet-review');
 }
 if(process.env.FIREBASE_AUTH_EMULATOR_HOST||process.env.FIRESTORE_EMULATOR_HOST)throw new Error('emulator-not-allowed');
 const {initializeApp,applicationDefault}=require('firebase-admin/app');
 const {getAuth}=require('firebase-admin/auth');
 const {getFirestore}=require('firebase-admin/firestore');
 const app=initializeApp({projectId,credential:applicationDefault()});
 const auth=getAuth(app),manager=auth.tenantManager();
 if(tenantId)await manager.getTenant(tenantId);
 const report=await inspectCutover(getFirestore(app),auth,tenantId?manager.authForTenant(tenantId):null,historicalReview);
 console.log(JSON.stringify({projectId,mode:'read-only',tenantChecked:!!tenantId,...report},null,2));
 if(Object.keys(report.blockers).length)process.exitCode=2;
}

if(require.main===module)main().catch(error=>{
 const code=String(error.code||error.message||'').match(/^[\w/-]+$/)?.[0]||'check-credentials-and-permissions';
 console.error(`Read-only cutover preflight failed: ${code}`);
 process.exitCode=1;
});
module.exports={inspectCutover};
