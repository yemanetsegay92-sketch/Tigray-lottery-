'use strict';
// Security Rules tests on the local Firestore emulator only.
// Uses synthetic users and the public web SDK (never production credentials).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { collection, doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, serverTimestamp, writeBatch } = require('firebase/firestore');
if(!process.env.FIRESTORE_EMULATOR_HOST ||
   !/^demo-/.test(String(process.env.GCLOUD_PROJECT||''))) {
  throw new Error('Security Rules tests require isolated demo- Firestore emulator.');
}
let testEnv, general, assigned, unassigned, buyer, anonymous;
function validLottery(overrides={}){
  return {name:'Synthetic lottery',description:'',price:100,min:1,max:999,
    status:'active',approvalMode:'manual',createdAt:new Date(),adminIds:[],nextTicketNumber:1,
    awards:['First Prize'],paymentAccounts:[{bank:'CBE',number:'1000123456789',holderName:'Test Holder'}],
    ...overrides};
}
before(async()=>{
  testEnv=await initializeTestEnvironment({
    projectId:process.env.GCLOUD_PROJECT,
    firestore:{rules:fs.readFileSync('firestore.rules','utf8')}
  });
  await testEnv.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    await Promise.all([
      setDoc(doc(db,'users','admin-1'),{role:'generalAdmin',lotteryIds:[]}),
      setDoc(doc(db,'users','lottery-1'),{role:'lotteryAdmin',lotteryIds:['lot-a']}),
      setDoc(doc(db,'users','lottery-2'),{role:'lotteryAdmin',lotteryIds:['lot-b']}),
      setDoc(doc(db,'lotteries','lot-a'),validLottery()),
      setDoc(doc(db,'lotteries','legacy-lot'),{
        name:'Legacy lottery',description:'',price:100,min:1,max:999,
        status:'closed',createdAt:new Date(),adminIds:[],nextTicketNumber:1
      }),
      setDoc(doc(db,'ticketRequests','req-1'),{lotteryId:'lot-a',status:'pending',total:100}),
      setDoc(doc(db,'paymentClaims','claim-1'),{requestId:'req-1',status:'consumed'}),
      setDoc(doc(db,'tickets','lot-a_10'),{lotteryId:'lot-a',requestId:'req-1',number:10}),
      setDoc(doc(db,'publicStatus','hashed-phone','requests','req-1'),{lotteryId:'lot-a',status:'pending'})
      ,setDoc(doc(db,'customerProfiles','buyer-1'),{uid:'buyer-1',phone:'0911000000',phoneVerified:true,companyId:'tigray-lottery'})
      ,setDoc(doc(db,'walletAccounts','tigray-lottery_buyer-1'),{uid:'buyer-1',companyId:'tigray-lottery',balanceSantim:10000})
      ,setDoc(doc(db,'customerProfiles','admin-1'),{uid:'admin-1',phone:'0911000099',phoneVerified:true,companyId:'tigray-lottery'})
      ,setDoc(doc(db,'walletAccounts','tigray-lottery_admin-1'),{uid:'admin-1',companyId:'tigray-lottery',balanceSantim:10000})
      ,setDoc(doc(db,'customerProfiles','lottery-1'),{uid:'lottery-1',phone:'0911000098',phoneVerified:true,companyId:'tigray-lottery'})
      ,setDoc(doc(db,'walletAccounts','tigray-lottery_lottery-1'),{uid:'lottery-1',companyId:'tigray-lottery',balanceSantim:10000})
      ,setDoc(doc(db,'walletLedger','ledger-1'),{uid:'buyer-1',companyId:'tigray-lottery',amountSantim:10000})
      ,setDoc(doc(db,'depositRequests','deposit-1'),{uid:'buyer-1',companyId:'tigray-lottery',amountSantim:10000,status:'pending'})
      ,setDoc(doc(db,'walletObligations','req-1'),{lotteryId:'lot-a',requestId:'req-1',amountSantim:10000,settledSantim:0})
      ,setDoc(doc(db,'walletSettlements','settlement-1'),{lotteryId:'lot-a',requestId:'req-1',amountSantim:5000})
      ,setDoc(doc(db,'walletFinancialAudits','audit-1'),{operation:'deposit_credit',amountSantim:10000})
      ,setDoc(doc(db,'walletDepositVerificationAttempts','deposit-1'),{uid:'buyer-1',state:'started'})
      ,setDoc(doc(db,'walletDepositRateLimits','rate-1'),{count:1})
      ,setDoc(doc(db,'walletCustomerIdentityClaims','identity-1'),{uid:'buyer-1',companyId:'tigray-lottery',identityType:'email'})
      ,setDoc(doc(db,'companyWalletConfig','tigray-lottery'),{companyId:'tigray-lottery',bank:'CBE',receivingAccount:'1000123456789',receivingHolderName:'Test Holder'})
    ]);
  });
  general=testEnv.authenticatedContext('admin-1');
  assigned=testEnv.authenticatedContext('lottery-1');
  unassigned=testEnv.authenticatedContext('lottery-2');
  buyer=testEnv.authenticatedContext('buyer-1',{phone_number:'+251911000000'});
  anonymous=testEnv.unauthenticatedContext();
});
test('customers can read only their own financial records and no client can change balances',async()=>{
 await assertSucceeds(getDoc(doc(buyer.firestore(),'customerProfiles','buyer-1')));
 await assertSucceeds(getDoc(doc(buyer.firestore(),'walletAccounts','tigray-lottery_buyer-1')));
 await assertSucceeds(getDoc(doc(buyer.firestore(),'walletLedger','ledger-1')));
 await assertSucceeds(getDoc(doc(buyer.firestore(),'depositRequests','deposit-1')));
 for(const c of [buyer,general,assigned,unassigned,anonymous]){
  await assertFails(updateDoc(doc(c.firestore(),'walletAccounts','tigray-lottery_buyer-1'),{balanceSantim:99999999}));
  await assertFails(setDoc(doc(c.firestore(),'walletLedger','forged-'+(c.app?.name||'anon')),{uid:'buyer-1',amountSantim:99999999}));
 }
 await assertFails(getDoc(doc(unassigned.firestore(),'walletAccounts','tigray-lottery_buyer-1')));
 await assertFails(getDoc(doc(anonymous.firestore(),'depositRequests','deposit-1')));
});
test('customer recovery fences stale sessions without exposing recovery state or hashes',async()=>{
 const uid='buyer-1';
 const state=context=>doc(context.firestore(),'customerPasswordRecoveryState',uid);
 const wallet=context=>doc(context.firestore(),'walletAccounts','tigray-lottery_buyer-1');
 const old=testEnv.authenticatedContext(uid,{auth_time:120});
 const fresh=testEnv.authenticatedContext(uid,{auth_time:121});
 await testEnv.withSecurityRulesDisabled(context=>setDoc(state(context),{status:'redeeming'}));
 try{
  await assertFails(getDoc(wallet(fresh)));
  await testEnv.withSecurityRulesDisabled(context=>setDoc(state(context),{status:'idle',revokedAtSeconds:120}));
  await assertFails(getDoc(wallet(old)));
  await assertSucceeds(getDoc(wallet(fresh)));
  await assertFails(getDoc(state(fresh)));
  await assertFails(setDoc(state(fresh),{status:'idle'}));
  await assertFails(setDoc(doc(fresh.firestore(),'customerPasswordRecoveryTokens','fake-hash'),{uid,used:false}));
 }finally{
  await testEnv.withSecurityRulesDisabled(context=>deleteDoc(state(context)));
 }
});
test('tenant cutover requires TOTP for admin access without changing stored identities',async()=>{
 const contextFor=(uid,firebase)=>testEnv.authenticatedContext(uid,{firebase});
 const totp={tenant:'admin-tenant',sign_in_second_factor:'totp',sign_in_provider:'password',identities:{}};
 const config=context=>doc(context.firestore(),'securityConfiguration','adminAuth');
 await testEnv.withSecurityRulesDisabled(context=>setDoc(config(context),{tenantId:'admin-tenant'}));
 try{
  const migrated=contextFor('admin-1',totp);
  const scoped=contextFor('lottery-1',totp);
  await assertSucceeds(getDoc(doc(migrated.firestore(),'users','admin-1')));
  await assertSucceeds(getDoc(doc(scoped.firestore(),'ticketRequests','req-1')));
  for(const forbidden of [general,contextFor('admin-1',{...totp,sign_in_second_factor:'phone'}),
   contextFor('admin-1',{...totp,tenant:'different-tenant'}),contextFor('buyer-1',totp)]){
   await assertFails(getDoc(doc(forbidden.firestore(),'ticketRequests','req-1')));
  }
  await assertFails(getDoc(doc(scoped.firestore(),'walletAccounts','tigray-lottery_lottery-1')));
  await assertSucceeds(getDoc(doc(buyer.firestore(),'walletAccounts','tigray-lottery_buyer-1')));
  await assertFails(setDoc(config(migrated),{tenantId:'different-tenant'}));
 }finally{
  await testEnv.withSecurityRulesDisabled(context=>deleteDoc(config(context)));
 }
});
test('Lottery Admin identities cannot use overlapping customer wallet records',async()=>{
 await assertFails(getDoc(doc(assigned.firestore(),'customerProfiles','lottery-1')));
 await assertFails(getDoc(doc(assigned.firestore(),'walletAccounts','tigray-lottery_lottery-1')));
});
test('owner obligations and settlements are GM or assigned-admin read-only',async()=>{
 for(const name of ['walletObligations','walletSettlements']){
  const id=name==='walletObligations'?'req-1':'settlement-1';
  await assertSucceeds(getDoc(doc(general.firestore(),name,id)));
  await assertSucceeds(getDoc(doc(assigned.firestore(),name,id)));
  await assertFails(getDoc(doc(unassigned.firestore(),name,id)));
  await assertFails(getDoc(doc(buyer.firestore(),name,id)));
  await assertFails(updateDoc(doc(general.firestore(),name,id),{amountSantim:1}));
 }
});
test('financial audit, provider-attempt and rate-limit records are server-only and immutable',async()=>{
 for(const [name,id] of [['walletFinancialAudits','audit-1'],['walletDepositVerificationAttempts','deposit-1'],['walletDepositRateLimits','rate-1']]){
  for(const c of [buyer,general,assigned,unassigned,anonymous]){
   await assertFails(getDoc(doc(c.firestore(),name,id)));
   await assertFails(setDoc(doc(c.firestore(),name,'forged'),{count:999,amountSantim:999999}));
   await assertFails(updateDoc(doc(c.firestore(),name,id),{count:999}));
  }
 }
});
test('customer identity claims and the central receiving account are server-only',async()=>{
 for(const [name,id] of [['walletCustomerIdentityClaims','identity-1'],['companyWalletConfig','tigray-lottery']]){
  for(const c of [buyer,general,assigned,unassigned,anonymous]){
   await assertFails(getDoc(doc(c.firestore(),name,id)));
   await assertFails(setDoc(doc(c.firestore(),name,'forged'),{uid:'attacker',receivingAccount:'99999999'}));
   await assertFails(updateDoc(doc(c.firestore(),name,id),{uid:'attacker',receivingAccount:'99999999'}));
   await assertFails(deleteDoc(doc(c.firestore(),name,id)));
  }
 }
});
after(async()=>{if(testEnv)await testEnv.cleanup();});

test('bank claim ledger remains inaccessible even to a logged-in general admin',async()=>{
  for(const c of [general,assigned,unassigned,anonymous]){
    const r=doc(c.firestore(),'paymentClaims','claim-1');
    await assertFails(getDoc(r));
    await assertFails(setDoc(r,{requestId:'attacker',status:'consumed'}));
    await assertFails(deleteDoc(r));
  }
});
test('no browser account can forge a ticket approval, ticket, or request creation',async()=>{
  for(const c of [general,assigned,unassigned,anonymous]){
    await assertFails(updateDoc(doc(c.firestore(),'ticketRequests','req-1'),{status:'approved',ticketNumbers:[10]}));
    await assertFails(setDoc(doc(c.firestore(),'ticketRequests','req-new-'+c.app?.name),{status:'approved',lotteryId:'lot-a'}));
    await assertFails(setDoc(doc(c.firestore(),'tickets','lot-a_11'),{lotteryId:'lot-a',number:11}));
    await assertFails(deleteDoc(doc(c.firestore(),'tickets','lot-a_10')));
  }
});
test('only assigned lottery admin or general admin can view private purchase and ticket',async()=>{
  await assertSucceeds(getDoc(doc(general.firestore(),'ticketRequests','req-1')));
  await assertSucceeds(getDoc(doc(assigned.firestore(),'ticketRequests','req-1')));
  await assertSucceeds(getDoc(doc(assigned.firestore(),'tickets','lot-a_10')));
  await assertFails(getDoc(doc(unassigned.firestore(),'ticketRequests','req-1')));
  await assertFails(getDoc(doc(unassigned.firestore(),'tickets','lot-a_10')));
  await assertFails(getDoc(doc(anonymous.firestore(),'ticketRequests','req-1')));
});
test('only general admin can assign users and create lotteries',async()=>{
  await assertSucceeds(updateDoc(doc(general.firestore(),'users','lottery-1'),{lotteryIds:['lot-a','lot-b']}));
  await assertFails(updateDoc(doc(assigned.firestore(),'users','lottery-1'),{role:'generalAdmin'}));
  await assertFails(setDoc(doc(assigned.firestore(),'lotteries','illegal-lot'),{status:'active'}));
  await assertFails(setDoc(doc(anonymous.firestore(),'users','fake-admin'),{role:'generalAdmin'}));
  await assertFails(setDoc(doc(general.firestore(),'lotteries','invalid-lot'),{status:'active',price:100}));
  await assertSucceeds(setDoc(doc(general.firestore(),'lotteries','approved-lot'),validLottery()));
  const missingMode=validLottery();delete missingMode.approvalMode;
  await assertFails(setDoc(doc(general.firestore(),'lotteries','missing-mode'),missingMode));
  await assertFails(setDoc(doc(general.firestore(),'lotteries','bad-mode'),validLottery({approvalMode:'sometimes'})));
  await assertSucceeds(setDoc(doc(general.firestore(),'lotteries','automatic-lot'),validLottery({approvalMode:'automatic'})));
});
test('General Admin can atomically create an automatic lottery and matching audit record',async()=>{
  const db=general.firestore();
  const lotteryRef=doc(collection(db,'lotteries'));
  const auditRef=doc(collection(db,'auditLogs'));
  const batch=writeBatch(db);
  batch.set(lotteryRef,validLottery({approvalMode:'automatic',createdAt:serverTimestamp()}));
  batch.set(auditRef,{action:'createLottery',lotteryId:lotteryRef.id,
    approvalMode:'automatic',adminId:'admin-1',createdAt:serverTimestamp(),
    paymentAccountBanks:['CBE']});
  await assertSucceeds(batch.commit());
});
test('lottery writes enforce the full schema and protect server allocation fields',async()=>{
  const ref=doc(assigned.firestore(),'lotteries','lot-a');
  await assertSucceeds(updateDoc(ref,{name:'Assigned admin edit'}));
  await assertSucceeds(updateDoc(ref,{paymentAccounts:[{bank:'CBE',number:'1000999999999',holderName:'Changed Holder'}]}));
  await assertFails(updateDoc(ref,{nextTicketNumber:900}));
  await assertFails(updateDoc(ref,{cleanupInProgress:true}));
  await assertFails(updateDoc(ref,{approvalMode:'automatic'}));
  await assertFails(updateDoc(ref,{approvalMode:deleteField()}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','lot-a'),{nextTicketNumber:900}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','lot-a'),{cleanupInProgress:true}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','lot-a'),{extraData:'schema pollution'}));
  await assertSucceeds(updateDoc(doc(general.firestore(),'lotteries','legacy-lot'),{name:'Legacy edit'}));
  await assertSucceeds(updateDoc(doc(general.firestore(),'lotteries','legacy-lot'),{awards:['First Prize']}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','legacy-lot'),{approvalMode:'automatic'}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','legacy-lot'),{awards:deleteField()}));
  await assertFails(updateDoc(doc(general.firestore(),'lotteries','lot-a'),{paymentAccounts:deleteField()}));
});
test('buyer status is public-readable but no browser role can forge approved status',async()=>{
  await assertSucceeds(getDoc(doc(anonymous.firestore(),'publicStatus','hashed-phone','requests','req-1')));
  for (const c of [general,assigned,unassigned,anonymous]) {
    await assertFails(updateDoc(doc(c.firestore(),'publicStatus','hashed-phone','requests','req-1'),{status:'approved'}));
  }
});
test('server-owned queues and replay records reject every browser role',async()=>{
  for (const c of [general,assigned,unassigned,anonymous]) {
    await assertFails(setDoc(doc(c.firestore(),'autoPaymentQueue','req-1'),{state:'pending'}));
    await assertFails(getDoc(doc(c.firestore(),'autoApprovalActivations','lot-a')));
    await assertFails(setDoc(doc(c.firestore(),'autoApprovalActivations','lot-a'),{enabled:true}));
    await assertFails(setDoc(doc(c.firestore(),'buyerNotificationQueue','req-1'),{state:'pending'}));
    await assertFails(setDoc(doc(c.firestore(),'receiptUploadClaims','claim-2'),{requestId:'req-1'}));
  }
});

test('danmart4 creation, draw changes and staff configuration require the server',async()=>{
 const db=general.firestore();
 await assertFails(setDoc(doc(db,'lotteries','danmart4'),validLottery()));
 await testEnv.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'lotteries','danmart4'),validLottery({status:'hidden'})));
 await assertFails(updateDoc(doc(db,'lotteries','danmart4'),{status:'active'}));
 await assertFails(getDoc(doc(db,'autoApprovalActivations','danmart4')));
 await assertFails(getDoc(doc(anonymous.firestore(),'lotteries','danmart4','daily','example')));
});
