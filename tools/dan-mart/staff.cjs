'use strict';
// Operator tool. Preparing a plan is offline. No passwords, emails, custom
// admin claims, broad users/{uid} documents or activation commands.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const ID='dan-mart-round-4';
const slots=[...Array.from({length:8},(_,i)=>'employee-'+(i+1)),'administrator'];
const template=()=>({lotteryId:ID,tenantId:'',users:slots.map(slot=>({slot,email:'',displayName:''}))});
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
function validate(input){
  check(input.lotteryId===ID&&/^[a-zA-Z0-9-]{1,128}$/.test(input.tenantId||''),'Wrong target');
  check(Array.isArray(input.users)&&input.users.length===slots.length,'Nine identities required');
  const emails=new Set(),ids=new Set();
  const users=slots.map(slot=>{
    const entry=input.users.find(u=>u.slot===slot);
    check(entry&&Object.keys(entry).every(k=>['email','slot','displayName','uid'].includes(k)),'Seat or field not allowed');
    const email=String(entry.email).trim().toLowerCase(),displayName=String(entry.displayName||'').trim();
    check(email.length<=254&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)&&!emails.has(email),'Invalid or repeated email');
    check(displayName.length>0&&displayName.length<100&&!/[\x00-\x1f]/.test(displayName),'Invalid name');
    const uid=entry.uid||'dm4_'+randomUUID();
    check(/^dm4_[a-f0-9-]{36}$/.test(uid)&&!ids.has(uid),'Invalid or repeated ID');
    ids.add(uid);emails.add(email);
    return {slot,email,displayName,uid};
  });
  return {tenantId:input.tenantId,lotteryId:ID,users};
}
function seats(plan){
  const users=validate(plan).users;
  return {employees:users.slice(0,8).map(v=>v.uid),administrator:users[8].uid};
}
// Trusted installer passes the already authorized isolated tenant Auth object.
// Use the saved plan on retries. Occupied or enabled identities are never changed.
async function stage(auth,plan){
  check(auth.tenantId===plan.tenantId&&plan.users.every(u=>u.uid),'Use the saved plan and assigned tenant');
  const {users}=validate(plan);
  const missing=[];
  const lookup=async fn=>{
    try{return await fn();}catch(e){if(e.code!=='auth/user-not-found')throw e;return null;}
  };
  for(const u of users){
    const [byMail,byID]=await Promise.all([lookup(()=>auth.getUserByEmail(u.email)),lookup(()=>auth.getUser(u.uid))]);
    if(!byMail&&!byID){missing.push(u);continue;}
    check(byMail?.uid===u.uid&&byID?.email===u.email&&byID.disabled===true&&byID.displayName===u.displayName,
      'Existing identity mismatch. No account changes permitted.');
  }
  for(const {email,uid,displayName} of missing){
    const record=await auth.createUser({email,uid,displayName,disabled:true,emailVerified:false});
    check(record.uid===uid&&record.disabled===true,'Enrollment failed');
  }
  return {created:missing.length,disabled:9};
}
async function verify(auth,plan){
  check(auth.tenantId===plan.tenantId&&plan.users.every(u=>u.uid),'Wrong tenant or unsaved plan');
  const ready=[];
  for(const u of validate(plan).users){
    const record=await auth.getUser(u.uid);
    check(record.uid===u.uid&&record.email===u.email&&record.tenantId===plan.tenantId,'Wrong identity');
    if(record.emailVerified&&!record.disabled&&record.multiFactor?.enrolledFactors?.some(x=>x.factorId==='totp'))ready.push(u.slot);
  }
  return {ready,missing:slots.filter(x=>!ready.includes(x))};
}
function writePrivate(file,value){
 const dir=path.resolve(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4','private-plan');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 fs.writeFileSync(path.join(dir,file),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
}
if(require.main===module){
 if(process.argv[2]==='--template')writePrivate('staff-input.json',template());
 else if(process.argv[2]==='--prepare'){
  const file=path.resolve(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4','private-plan','staff-input.json');
  const plan=validate(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));
  writePrivate('disabled-staff-plan.json',plan);writePrivate('seats.json',seats(plan));
  console.log('Prepared eight employees and one administrator. No remote accounts created.');
 }else throw Error('Use --template or --prepare');
}
module.exports={template,validate,stage,seats,verify};
