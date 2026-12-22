'use strict';
const assert=require('assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');
(async()=>{
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8289');
 assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
 process.env.DM4_CBE_ACCOUNT='0000000008013';
 const {setup}=require('./office-admin.cjs');
 const app=initializeApp({projectId:'demo-office-dm4'}),db=getFirestore(app),manager=getAuth(app).tenantManager();
 const by='installer@example.invalid',email='boss@example.invalid',pw=require('crypto').randomBytes(16).toString('hex');
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'dm4-')),'plan');
 const run=(...answers)=>setup({db,manager,by,file,ask:()=>answers.shift()||'',log:s=>assert(!s.includes(pw))});
 try{
 const t=await manager.createTenant({displayName:'DM4Office',emailSignInConfig:{enabled:true,passwordRequired:true}});
 await db.doc('securityConfiguration/adminAuth').set({tenantId:'other',publicAdminRecoveryBlocked:true});
 await db.doc('securityConfiguration/dm4Auth').set({tenantId:t.tenantId});
 const a=manager.authForTenant(t.tenantId),ref=db.doc('dm4Control/dan-mart-round-4');
 await assert.rejects(run('Owner',by,by),/separate/);
 await assert.rejects(run('Owner',email,email,'CREATE',pw,'different'),/confirmation/);
 await assert.rejects(run('Owner',email,email,'CREATE',pw,pw,'CHECK'),/Paused/);
 assert(!fs.readFileSync(file,'utf8').includes(pw));
 assert(!(await ref.get()).exists);
 const u=await a.getUserByEmail(email);assert(!u.emailVerified&&!u.disabled);
 await a.updateUser(u.uid,{emailVerified:true});
 await assert.rejects(run('CHECK','WAIT'),/Paused/);
 assert(!(await ref.get()).exists);
 await run('CHECK','REGISTER');
 assert(!fs.existsSync(file));assert.equal((await ref.get()).data().administrator,u.uid);
 assert.equal((await db.collection('dm4Audit').get()).size,1);
 await assert.rejects(run('Another'),/already exists/);
 assert.equal((await a.listUsers()).users.length,1);
 console.log('PASS client-only, password mismatch, unverified hold, resume, confirmation, locked registration, audit, no second administrator');
 }finally{await deleteApp(app)}
})().catch(e=>{console.error(e);process.exitCode=1});