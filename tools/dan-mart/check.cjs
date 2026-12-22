'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const check=(condition,msg)=>{if(!condition)throw Error(msg);};
const base=path.resolve(__dirname,'..');
check(process.platform==='win32'&&process.versions.node.split('.')[0]==='24','Windows and Node.js 24 required');
check(fs.existsSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')),'Windows PowerShell required');
const lines=fs.readFileSync(path.join(base,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/);
const files=new Set();
for(const line of lines){
 const [hash,name]=line.split('  ');
 check(/^[a-f0-9]{64}$/.test(hash)&&/^[\w./-]+$/.test(name)&&!name.includes('..')&&!path.isAbsolute(name),'Invalid file list');
 const file=path.join(base,name);
 check(!fs.lstatSync(file).isSymbolicLink()&&crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')===hash,'Damaged file '+name);
 files.add(name);
}
for(const name of fs.readdirSync(base,{recursive:true}))if(fs.statSync(path.join(base,name)).isFile()){
 check(files.has(name.replaceAll('\\','/'))||name==='SHA256SUMS.txt','Unexpected file '+name);
}
console.log('Verified',files.size,'files. No network or enrollment action performed.');
const home=path.join(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4');
console.log('Workstation key',fs.existsSync(path.join(home,'station.sealed'))?'present':'not enrolled');
console.log('Station record',fs.existsSync(path.join(home,'station.json'))?'present':'not provisioned');
console.log('Check Chrome 120+, extension IDs, dedicated accounts and client sign-off separately. This is not approval to operate.');
