'use strict';
// Offline-only. Produce records for review by the authorized installer.
// No Firebase Admin initialization or production writes from this utility.
const {stations:routesByPC,ID,ACCOUNT,spec,roster,binding,channels,insist}=require('../../lib/dan-mart/policy.cjs');
const {createPublicKey}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
function template(){
  return {administrator:'',employees:Array(3).fill(''),support:null,devices:Array.from({length:4},(_,i)=>({
    id:'pc'+(i+1),publicKey:'',routes:{[routesByPC['pc'+(i+1)]]:''},extensions:{}}))};
}
function plan(input){
  insist(ACCOUNT.number,'private_receiver_not_configured',400);
  const devices=input.devices.map(({id,publicKey,routes})=>{
    const k=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
    insist(k.asymmetricKeyType==='ed25519'&&k.export({format:'der',type:'spki'}).toString('base64')===publicKey);
    return {id,publicKey,routes,enabled:false};
  });
  const control={administrator:input.administrator,employees:input.employees,devices,support:input.support||null,
    assignments:input.assignments||Object.fromEntries(input.employees.map((id,i)=>[id,channels[i]])),
    active:false,installationAccepted:false,verifiedBinding:null,verifiedAtMs:null,startMs:null};
  const collector=roster(control);
  const stations=devices.map(({id,publicKey,routes},i)=>{
    const extensions={};
    for(const k of Object.keys(routes))if(k!=='telegram'){
      const id=input.devices[i].extensions?.[k];
      insist(/^[a-p]{32}$/.test(id),'missing_extension_id',400);
      extensions[k]=id;
    }
    return {lotteryId:ID,id,publicKey,routes,extensions,authorized:false};
  });
  return {records:{['dm4Lotteries/'+ID]:spec(),['dm4Control/'+ID]:control,
    ['autoApprovalActivations/'+ID]:{version:1,enabled:false,account:ACCOUNT.number,holderKey:ACCOUNT.holderName}},
    stations,expectedBinding:binding(collector)};
}
if(require.main===module){
  if(process.argv[2]==='--template')console.log(JSON.stringify(template(),null,2));
  else{
    const result=plan(JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')));
    const target=path.resolve(process.argv[3]);
    fs.mkdirSync(target,{mode:0o700});
    const write=(name,v)=>fs.writeFileSync(path.join(target,name+'.json'),JSON.stringify(v,null,2),{flag:'wx',mode:0o600});
    for(const s of result.stations)write(s.id,s);
    write('private-install-plan',{records:result.records,expectedBinding:result.expectedBinding});
    console.log('Prepared disabled installation records. No remote changes.');
  }
}
module.exports={plan,template};
