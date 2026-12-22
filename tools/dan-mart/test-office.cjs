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
 const {stage,challenge}=require('./office-stations.cjs'),crypto=require('node:crypto');
 const {link}=require('../../lib/dan-mart/link.cjs');
 const {launch}=require('../../lib/dan-mart/launch.cjs');
 const {ID,sha,gate}=require('../../lib/dan-mart/policy.cjs');
 const input={},slots=['pc1','pc2','pc3','pc4'];
 for(const id of slots)input[id]={publicKey:crypto.generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).toString('base64'),extension:id==='pc2'?'':'b'.repeat(32)};
 input.pc2.digest='1'.repeat(64);
 await assert.rejects(stage(db,by,input));
 const actor={uid:u.uid};
 await ref.update({workstations:{pc2:{uid:'w2'},pc3:{uid:'w3'},pc4:{uid:'w4'}}});
 const devices=await stage(db,by,input);assert.equal(devices.length,4);
 assert.deepEqual(await stage(db,by,input),devices);
 assert.equal((await ref.get()).data().active,false);
 const text=await challenge(db,by),m={text,business_connection_id:'fixture',chat:{id:999,type:'private'},from:{id:999,is_bot:false},date:Math.floor(Date.now()/1000)};
 const runLink=(owner,body=m)=>link(db,body,null,{YOAS_OWNER_ID:'111'},{connection:async id=>({is_enabled:true,id,user:{id:owner}})});
 assert.equal(await runLink(111),false);assert.equal(await runLink(222,{...m,forward_origin:{}}),false);
 assert.equal(await runLink(222),true);assert.equal(await runLink(222),false);
 const release='b'.repeat(64),p={op:'accept-installation',confirmed:true,confirm:ID,account:process.env.DM4_CBE_ACCOUNT,holder:'DAN MART',release};
 const env={VERCEL_ENV:'production',DM4_RELEASE_UNTIL_MS:String(Date.now()+200000),DM4_RELEASE_SHA256:sha(release),
  DAN_MART_ROUND_4_LIVE:'true',DM4_TELEGRAM_ENABLED:'true',DM4_TELEGRAM_MODE:'account',DM4_TELEGRAM_OWNER_ID:'222',
  DM4_TELEGRAM_DEVICE_SHA256:input.pc2.digest,DM4_TELEGRAM_QUEUE_KEY_HEX:'4'.repeat(64),DM4_TELEGRAM_CONNECTION_SHA256:sha('fixture'),
  TELEGRAM_ADMIN_WEBHOOK_SECRET:'mock',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',
  LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-10000).toISOString(),CHECK_ET_API_KEY:'mock',LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'c'.repeat(40)};
 await assert.rejects(launch(db,actor,p,env),/source_offline/);
 for(const ch of ['collector','telegram','whatsapp','imo'])await db.doc('dm4Sources/'+ch).set({online:true,at:new Date()});
 await assert.rejects(launch(db,actor,p,{}));await assert.rejects(launch(db,actor,p,{...env,DM4_RELEASE_UNTIL_MS:'1000'}));
 await assert.rejects(launch(db,{uid:'outsider'},p,env));
 await assert.rejects(launch(db,actor,{...p,account:'1000000008013'},env));
 assert.equal((await launch(db,actor,p,env)).active,true);
 await db.runTransaction(tx=>gate(tx,db,actor,env));
 await assert.rejects(launch(db,actor,p,env));
 await launch(db,actor,{op:'pause-sales',confirm:ID},env);
 await assert.rejects(db.runTransaction(tx=>gate(tx,db,actor,env)));
 await assert.rejects(launch(db,actor,p,env));
 console.log('PASS staged devices, pinned Telegram, guarded activation, pause and replay rejection');
 console.log('PASS client-only, password mismatch, unverified hold, resume, confirmation, locked registration, audit, no second administrator');
 }finally{await deleteApp(app)}
})().catch(e=>{console.error(e);process.exitCode=1});