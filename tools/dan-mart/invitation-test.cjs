'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
if(process.env.GCLOUD_PROJECT!=='demo-dan-mart'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080')throw Error('local test only');
const app=require('firebase-admin/app').initializeApp({projectId:'demo-dan-mart'});
const db=require('firebase-admin/firestore').getFirestore(app);
const {redeem}=require('../../lib/dan-mart/invitation.cjs');
const {ref,ID,sha}=require('../../lib/dan-mart/policy.cjs');
after(()=>require('firebase-admin/app').deleteApp(app));
test('one mailbox, one pending UID, one successful submission',async()=>{
 const uid='dm4_'+require('crypto').randomUUID(),email='client@example.test',token='a'.repeat(43),password='synthetic only password';
 const invite={uid,email,prior:'',slot:'administrator'},user={uid,email,tenantId:'staff',tokensValidAfterTime:'v',metadata:{creationTime:new Date().toUTCString()},providerData:[{providerId:'password'}]};
 const grant={uid,tenant:'staff',version:'v',address:sha(email),created:Date.parse(user.metadata.creationTime),expires:Date.now()+600000,state:'issued'};
 let count=0;
 const auth={getUser:async()=>user,updateUser:async(id,p)=>{assert.equal(id,uid);assert.deepEqual(p,{password,emailVerified:true});count++}};
 const base={tenantManager:()=>({authForTenant:id=>{assert.equal(id,'staff');return auth}})};
 const run=()=>redeem(db,base,{token,password});
 await db.doc('securityConfiguration/dm4Auth').set({tenantId:'staff'});
 await db.doc('securityConfiguration/adminAuth').set({tenantId:'other',publicAdminRecoveryBlocked:true});
 const doc=ref(db,'InvitationGrants',sha(token));
 await ref(db,'Setup',ID).set({invite});
 assert(!await run());
 for(const bad of [{expires:0},{address:sha('wrong')},{tenant:'other'},{uid:'wrong'},{version:'x'}]){
  await doc.set({...grant,...bad});assert(!await run());
 }
 await doc.set(grant);
 user.emailVerified=true;assert(!await run());user.emailVerified=false;
 assert(!await redeem(db,base,{token,password:'short'}));
 assert.deepEqual((await Promise.all([run(),run()])).sort(),[false,true]);
 assert.equal(count,1);assert(!await run());assert.deepEqual((await ref(db,'Setup',ID).get()).data(),{invite});
 assert(!(await ref(db,'Control',ID).get()).exists);
});
