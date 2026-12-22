'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {test,after}=require('node:test');
if(process.env.GCLOUD_PROJECT!=='demo-dan-mart'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080')throw Error('emulator only');
process.env.DM4_CBE_ACCOUNT='1000000018013';
process.env.DM4_MANAGED_ROUTING='true';
delete process.env.DAN_MART_ROUND_4_LIVE;
const app=require('firebase-admin/app').initializeApp({projectId:'demo-dan-mart'});
const db=require('firebase-admin/firestore').getFirestore(app);
const {manager,enroll}=require('../../lib/dan-mart/commission.cjs');
const {ID,control}=require('../../lib/dan-mart/policy.cjs');
const {authenticate}=require('../../lib/dan-mart/workstations.cjs');
const {sign}=require('./relay.cjs');
after(()=>require('firebase-admin/app').deleteApp(app));
test('isolated GM onboarding, revocation, signed sources, admin rotation and sales lock',async()=>{
 const users={},auth={tenantId:'staff',createUser:async u=>users[u.uid]={...u,tenantId:'staff',disabled:false},
 getUser:async id=>users[id],updateUser:async(id,p)=>Object.assign(users[id],p),revokeRefreshTokens:async()=>{}};
 const base={tenantManager:()=>({authForTenant:()=>auth})};
 const caller={uid:'general',firebase:{tenant:'root',sign_in_second_factor:'totp'}};
 const call=(op,p={})=>manager(db,base,caller,{op,...p});
 await db.doc('securityConfiguration/adminAuth').set({tenantId:'root',publicAdminRecoveryBlocked:true});
 await db.doc('securityConfiguration/dm4Auth').set({tenantId:'staff'});
 await db.doc('users/general').set({role:'lotteryAdmin'});
 await assert.rejects(call('report'));
 await db.doc('users/general').set({role:'generalAdmin'});
 await assert.rejects(manager(db,base,{uid:'general',firebase:{tenant:'root'}},{op:'report'}));
 await call('invite',{current:'',name:'First',email:'first@example.test'});
 const uid=(await call('report')).invite.uid;
 await assert.rejects(call('confirm',{uid}));
 users[uid].emailVerified=true;
 await call('confirm',{uid});
 await call('disable',{uid});assert(users[uid].disabled);
 await call('reactivate',{uid});assert(!users[uid].disabled);
 await assert.rejects(call('issue-code',{slot:'pc1',name:'Staff'}));
 for(const slot of ['pc1','pc2','pc3','pc4']){
  if(slot!=='pc1'){
   const operator=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
   const pub=operator.publicKey.export({type:'spki',format:'der'}).toString('base64');
   const pair=code=>{
    const payload={op:'pair',code},nonce=crypto.randomUUID(),at=Date.now();
    const signature=crypto.sign('sha256',Buffer.from(JSON.stringify([ID,'operator-v1',pub,nonce,at,payload])),{key:operator.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
    return authenticate(db,{payload,at,nonce,publicKey:pub,signature});
   };
   const opt={slot,name:'Staff'};
   const first=await call('issue-code',opt);
   await call('revoke-code',{slot});await assert.rejects(pair(first.code));
   const next=await call('issue-code',opt);await pair(next.code);await assert.rejects(pair(next.code));
  }
  const k=crypto.generateKeyPairSync('ed25519'),publicKey=k.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const pkt=code=>sign(k,slot,{op:'source-pair',publicKey,code,extension:slot==='pc2'?'':'a'.repeat(32),digest:'b'.repeat(64)});
  const old=await call('source-code',{slot}),fresh=await call('source-code',{slot});
  await assert.rejects(enroll(db,pkt(old.code)));
  const packet=pkt(fresh.code);
  await assert.rejects(enroll(db,{...packet,signature:'x'.repeat(88)}));
  await enroll(db,packet);await assert.rejects(enroll(db,packet));
 }
 const rows=(await call('report')).rows;
 await call('register',{fingerprints:Object.fromEntries(rows.map(x=>[x.id,x.fingerprint]))});
 assert.equal((await control(db).get()).data().devices.length,4);
 await call('telegram');
 await assert.rejects(call('release',{confirmed:true,confirm:ID}));
 await assert.rejects(call('pause',{confirm:ID}));
 await call('invite',{name:'New',email:'second@example.test',current:uid,replace:true});
 const second=(await call('report')).invite.uid;
 users[second].emailVerified=true;
 await call('confirm',{uid:second,replace:true});
 assert(users[uid].disabled);assert.equal((await call('report')).admin.uid,second);
 assert.equal((await control(db).get()).data().active,false);
 assert(!(await db.doc('lotteries/'+ID).get()).exists);
 assert(!(await db.doc('autoApprovalActivations/'+ID).get()).exists);
});
