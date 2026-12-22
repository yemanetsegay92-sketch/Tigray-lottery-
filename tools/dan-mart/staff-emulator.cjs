'use strict';
const assert=require('node:assert/strict');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {template,validate,stage,seats,verify}=require('./staff.cjs');
async function test(){
 assert.equal(process.env.GCLOUD_PROJECT,'demo-dm4-staff');
 assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
 assert.ok(!process.env.GOOGLE_APPLICATION_CREDENTIALS&&!process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
 const app=initializeApp({projectId:'demo-dm4-staff'});
 try{
  const manager=getAuth(app).tenantManager();
  const tenant=await manager.createTenant({displayName:'DM4Demo',emailSignInConfig:{enabled:true,passwordRequired:true}});
  const auth=manager.authForTenant(tenant.tenantId);
  const t=template(false,true);t.tenantId=tenant.tenantId;
  t.users.forEach((u,i)=>{u.email='fixture-'+i+'@example.invalid';u.displayName='Fictional '+i;});
  const plan=validate(t);
  assert.equal(new Set([...seats(plan).employees,seats(plan).administrator]).size,4);
  assert.throws(()=>validate({...t,users:t.users.slice(1)}));
  assert.throws(()=>validate({...t,users:t.users.map(u=>({...u,email:t.users[0].email}))}));
  assert.deepEqual(await stage(auth,plan),{created:4,disabled:4});
  assert.equal((await stage(auth,plan)).created,0);
  assert.equal((await verify(auth,plan)).missing.length,4);
  const accounts=await auth.listUsers();
  assert.equal(accounts.users.length,4);assert.ok(accounts.users.every(x=>x.disabled&&!x.customClaims));
  await assert.rejects(stage(auth,{...plan,tenantId:'other'}));
  await assert.rejects(stage(auth,validate(t)),/mismatch/);
  console.log('PASS four disabled tenant identities, collision guard, email readiness hold, idempotent replay');
 }finally{await deleteApp(app);}
}
test().catch(e=>{console.error(e.message);process.exitCode=1;});
