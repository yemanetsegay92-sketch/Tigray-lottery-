'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {powershell}=require('./image.cjs');

// Pass data through anonymous pipes, never process arguments or an env file.
function protect(value,open) {
  const script=[
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$result=[Security.Cryptography.ProtectedData]::'+(open?'Unprotect':'Protect')+'($data,$null,$scope)',
    '[Console]::Write([Convert]::ToBase64String($result))'
  ].join('\n');
  const output=execFileSync(powershell,['-NoProfile','-NonInteractive','-Command',script],{
    windowsHide:true,input:value.toString('base64'),timeout:10000,stdio:['pipe','pipe','ignore']
  });
  return Buffer.from(output.toString('ascii'),'base64');
}
function device(root,create=false) {
  const dir=path.join(root,'YOAS-Desk','unattended');
  const file=path.join(dir,'device.dpapi');
  if(create&&!fs.existsSync(file)){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    fs.writeFileSync(file,protect(randomBytes(32),false),{flag:'wx',mode:0o600,flush:true});
  }
  const raw=protect(fs.readFileSync(file),true);
  if(raw.length!==32)throw Error('Device unavailable');
  return raw.toString('base64url');
}
module.exports={device};
