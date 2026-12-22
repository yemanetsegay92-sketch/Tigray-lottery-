'use strict';
// Run from the installer's authorized Cloud Shell only. No browser or public bootstrap endpoint.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const projectId='tigiray-lottery',url='https://www.tigraylottery.com/admin/dan-mart';
const stop=(yes,msg)=>{if(!yes)throw Object.assign(Error(msg),{office:msg})};
function cloud(token){
 const {initializeApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth');
 const {Firestore}=require('@google-cloud/firestore');
 const {GoogleAuth,OAuth2Client}=require(require.resolve('google-auth-library',{paths:[require.resolve('google-gax',{paths:[require.resolve('@google-cloud/firestore')]})]}));
 const client=new OAuth2Client();client.setCredentials({access_token:token});
 const db=new Firestore({projectId,auth:new GoogleAuth({projectId,authClient:client})});
 const app=initializeApp({projectId,credential:{getAccessToken:async()=>({access_token:token,expires_in:1800})}});
 return {db,manager:getAuth(app).tenantManager()};
}
async function preflight(db,manager){
 const {staffTenant}=require('../../lib/dan-mart/auth.cjs');
 const {ID}=require('../../lib/dan-mart/policy.cjs');
 const tenantId=await staffTenant(db);
 const [tenant,policy,...docs]=await Promise.all([manager.getTenant(tenantId),db.doc('securityConfiguration/adminAuth').get(),
 ...['dm4Control','dm4Lotteries','lotteries','autoApprovalActivations'].map(k=>db.doc(k+'/'+ID).get())]);
 stop(policy.data()?.publicAdminRecoveryBlocked===true&&tenant.emailSignInConfig?.enabled&&tenant.emailSignInConfig.passwordRequired,'Staff login policy unavailable. Stop.');
 stop(!docs.some(d=>d.exists),'Register or activation already exists. Nothing overwritten. Use the staff login and check the administrator.');
 return manager.authForTenant(tenantId);
}
async function setup({db,manager,by,file,ask,log=console.log}){
 const {validate}=require('./staff.cjs'),{commissionAdmin}=require('./commission-admin.cjs');
 const auth=await preflight(db,manager);
 let plan;
 if(fs.existsSync(file)){
   const st=fs.lstatSync(file);
   stop(st.isFile()&&(process.platform==='win32'||!(st.mode&0o077)),'Unsafe saved plan.');
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));
   stop(saved.by===by&&saved.plan.users.length===1&&saved.plan.users[0].uid&&saved.plan.tenantId===auth.tenantId,'Wrong setup session.');
   plan=validate(saved.plan);
 }else{
   const displayName=await ask('Client administrator full name');
   const email=(await ask('Client work email')).toLowerCase();
   stop(email===(await ask('Repeat work email')).toLowerCase(),'Addresses differ.');
   stop(email!==by.toLowerCase()&&!/\+dm4/i.test(email),'Use a separate client address.');
   plan=validate({lotteryId:'dan-mart-round-4',tenantId:auth.tenantId,users:[{slot:'administrator',email,displayName}]});
 }
 const u=plan.users[0];
 log('Only administrator: '+u.displayName+' <'+u.email+'>. Sales remain OFF.');
 const find=async f=>{try{return await f()}catch(e){if(e.code==='auth/user-not-found')return null;throw e}};
 const [uid,mail]=await Promise.all([find(()=>auth.getUser(u.uid)),find(()=>auth.getUserByEmail(u.email))]);
 stop(!uid&&!mail||uid?.uid===u.uid&&mail?.uid===u.uid&&uid.email===u.email&&uid.displayName===u.displayName&&uid.tenantId===auth.tenantId,'Account conflict. No takeover allowed.');
 if(!uid||uid.disabled){
   stop(!uid||!uid.emailVerified,'Disabled verified account. Stop.');
   stop(await ask('Check client ownership and spelling. Type CREATE')==='CREATE','Cancelled.');
   const pw=await ask('Client enters a private 16-100 character password',true);
   stop(pw.length>=16&&pw.length<=100&&pw.trim()===pw&&pw===await ask('Repeat password',true),'Password length or confirmation failed.');
   if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify({by,plan}),{flag:'wx',mode:0o600});
   await commissionAdmin(db,auth,plan,by,'prepare',pw);
 }
 log('Use a separate browser at '+url+'. Sign in, select Send verification email and open the link in the client mailbox.');
 for(let i=0;i<6;i++){
   stop(await ask('After verification type CHECK')==='CHECK','Paused. Run again to resume.');
   const r=await auth.getUser(u.uid);
   stop(r.email===u.email&&!r.disabled&&r.tenantId===auth.tenantId,'Identity changed.');
   if(r.emailVerified)break;
   log('Email still unverified. No access granted.');
 }
 await commissionAdmin(db,auth,plan,by,'check');
 stop(await ask('Verified '+u.email+'. Type REGISTER to open staff access only')==='REGISTER','Paused. Run again to resume.');
 await commissionAdmin(db,auth,plan,by,'register');
 const cfg=(await db.doc('dm4Control/dan-mart-round-4').get()).data();
 stop(cfg?.administrator===u.uid&&cfg.active===false&&!cfg.installationAccepted&&cfg.staffOnly&&cfg.employees.length===0&&!cfg.devices.length,'Check register status before continuing.');
 fs.unlinkSync(file);
 log('REGISTERED. One administrator. Sales OFF. Devices OFF. Sign out and back in at '+url);
}
async function main(){
 stop(process.stdin.isTTY&&process.platform==='linux'&&+process.versions.node.split('.')[0]>=20,'Open Google Cloud Shell with Node 20 or newer.');
 for(const key of Object.keys(process.env))stop(!key.includes('EMULATOR')&&!['GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE','FIREBASE_CONFIG','GOOGLE_API_USE_MTLS_ENDPOINT','NODE_TLS_REJECT_UNAUTHORIZED'].includes(key),'Use a clean Cloud Shell.');
 const g=(...args)=>execFileSync('gcloud',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();
 const by=g('auth','list','--filter=status:ACTIVE','--format=value(account)');
 stop(/^[^\s@]+@[^\s@]+$/.test(by)&&!by.endsWith('gserviceaccount.com'),'Sign in with your authorized installer account.');
 const ask=(label,secret=false)=>{
   process.stdout.write(label+': ');
   try{return execFileSync('/bin/bash',['--noprofile','--norc','-c','IFS= read -r '+(secret?'-s ':'')+'value || exit 1; printf %s "$value"'],{stdio:['inherit','pipe','inherit'],encoding:'utf8'});}
   finally{if(secret)console.log()}
 };
 console.log('DAN MART ROUND 4 | '+projectId+' | installer '+by);
 const mode=ask('Type TEST, SETUP, STATIONS, TELEGRAM or ROUTING');
 stop(['TEST','SETUP','STATIONS','TELEGRAM','ROUTING'].includes(mode),'Cancelled.');
 const token=g('auth','print-access-token','--account='+by,'--project='+projectId);
 const perms=['firebaseauth.users.create','firebaseauth.users.update','firebaseauth.users.get','identitytoolkit.tenants.get','datastore.entities.create','datastore.entities.update','datastore.entities.get','datastore.entities.list','datastore.databases.get'];const s=await fetch('https://cloudresourcemanager.googleapis.com/v1/projects/'+projectId+':testIamPermissions',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({permissions:perms})});const access=(await s.json()).permissions||[];
 stop(s.ok&&perms.every(p=>access.includes(p)),'Missing Cloud project permissions. Use the authorized installer account.');
 if(mode==='TEST'){
   const {db,manager}=cloud(token);
   try{await preflight(db,manager);console.log('READY. Project access verified. No administrator created.')}finally{await db.terminate()}
   return;
 }
 const account=ask('Check installer identity. Enter the approved DAN MART CBE number privately',true);
 stop(crypto.createHash('sha256').update(account).digest('hex')==='b2c9f57a912a4e49a54317ee9fa888a8b329ef2ffb42fad85db3f5361a6be788','Receiver mismatch. No account created.');
 process.env.DM4_CBE_ACCOUNT=account;
 const {db,manager}=cloud(token);
 try{if(mode!=='SETUP')return await require('./office-stations.cjs').office(db,by,mode,ask);await setup({db,manager,by,file:path.join(os.homedir(),'.dan-mart-first-admin.json'),ask})}
 finally{await db.terminate()}
}
if(require.main===module)main().catch(e=>{console.error(e.office||'Setup stopped. Check project permissions, connection and inputs. Resume with the same account. '+String(e.safeCode||e.code||'').replace(/[^a-z0-9_/-]/gi,'').slice(0,48));process.exitCode=1});
module.exports={cloud,setup,preflight};
