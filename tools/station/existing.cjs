'use strict';
// Only for the fingerprinted, existing, offline personal PC. Never shipped to stations.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const home=path.join(process.env.LOCALAPPDATA,'YOAS-Test-Round-4'),program=path.join(home,'program');
const bank=path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension');
const source=path.resolve(__dirname,'../../test-artifacts/station-release');
const backup=path.join(home,'before-round4-history');
const read=(base,n)=>fs.readFileSync(path.join(base,n)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const sums='SHA256SUMS.txt';
assert.equal(sha(read(program,sums)),'984b11551a110714e5e2ca0ddb1c8237ddfced13102e3203df40a637a72d3029');
assert.equal(sha(read(source,sums)),'3a0f35a436c4f286b7702eaf378ff2b878f62e8c8c69fbda1bb2fcdfa48cc710');
const {verify}=require(path.join(program,'launch.cjs'));verify(program);verify(source);
const bankPins={'manifest.json':'3e2c23d4c8aa2424e443de2e17eb277e8297b31c82679a9bd4564f7a208788db',
 'parser.js':'ee0081099d34502371532bbea7411d9809596bed3c17128e7dd49297f9ff1328',
 'popup.html':'1c66fbfc61eaa1775a0504e3bb21a1c50b63ba1eeb1e7ba66b8b2880964981cc'};
for(const [n,h] of Object.entries(bankPins))assert.equal(sha(read(bank,n)),h);
const line=(s,a,b)=>{assert.equal(s.split(a).length,2);return s.replace(a,()=>b);};
const next={};
for(const f of ['domain/draw.cjs','domain/amount.cjs','domain/service.cjs','domain/intake.cjs','domain/history.cjs',
 'policy.cjs','desk.css','desk.js','access.cjs','previous.js','engine.cjs'])next[f]=read(source,f);
next['db.cjs']=line(read(source,'db.cjs').toString(),"const ID='YOAS-Round4-Station'","const ID='YOAS-Test-Round-4'");
next['server.cjs']=line(read(source,'server.cjs').toString(),"path.join(__dirname,'collector')","path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension')");
let html=line(read(source,'index.html').toString(),'Only on a clean authorized test station, load the collector folder next to reader. Never load a second collector.','Keep the existing collector and the same Chrome profile. Never install another collector.');
next['index.html']=line(html,'Private code from Install','Private code from Setup-test-admin.cmd');
const launcher=read(program,'launch.cjs').toString();
next['launch.cjs']=line(launcher," assert(['open','background'].includes(action));",
 " if(action==='admin-setup'){require('./access.cjs').provision(home());return;}\n assert(['open','background','stop'].includes(action));");
next['launch.cjs']=line(next['launch.cjs']," if(!await running(key)){",read(__dirname,'stop.txt').toString()+"\n if(!await running(key)){");
next['Setup-test-admin.cmd']='@echo off\r\ncd /d "%~dp0"\r\n"runtime\\node.exe" --no-warnings launch.cjs admin-setup\r\npause\r\n';
next['Stop.cmd']='@echo off\r\ncd /d "%~dp0"\r\n"runtime\\node.exe" --no-warnings launch.cjs stop\r\nif errorlevel 1 pause\r\n';
const manifest=Object.fromEntries(read(program,sums).toString().trim().split(/\r?\n/).map(s=>s.split('  ').reverse()));
for(const [n,b] of Object.entries(next))manifest[n]=sha(b);
next[sums]=Object.keys(manifest).sort().map(n=>manifest[n]+'  '+n).join('\n')+'\n';
const changes=Object.entries(next).map(([n,b])=>[program,n,b]).concat(['parser.js','popup.html','manifest.json'].map(n=>[bank,n,read(source,'collector/'+n)]));
const stage=path.resolve(__dirname,'../../test-artifacts/original-stage');
for(const [dir,n,data] of changes){
  if(n.endsWith('.js')||n.endsWith('.cjs'))new (require('vm').Script)(data.toString());
}
assert.deepEqual(JSON.parse(read(source,'collector/manifest.json')),{...JSON.parse(read(bank,'manifest.json')),version:'0.3.4'});
assert(!fs.existsSync(backup));
if(process.argv[2]==='stage'){
 fs.cpSync(program,stage,{recursive:true,errorOnExist:true,force:false});
 for(const [n,b] of Object.entries(next))fs.writeFileSync(path.join(stage,n),b);
 verify(stage);console.log('Isolated original application prepared for private compatibility checks.');
}else if(process.argv[2]==='apply'){
 verify(stage);assert.equal(sha(read(stage,sums)),sha(next[sums]));
 const write=(f,data)=>{fs.writeFileSync(f+'.y4tmp',data,{flag:'wx',flush:true});fs.renameSync(f+'.y4tmp',f);};
 fs.mkdirSync(backup);
 const applied=[];
 for(const [dir,n] of changes){
   const name=path.join(dir,n),save=path.join(backup,dir===bank?'collector':'program',n);
   if(fs.existsSync(name)){
     assert(fs.lstatSync(name).isFile());fs.mkdirSync(path.dirname(save),{recursive:true});
     fs.copyFileSync(name,save,fs.constants.COPYFILE_EXCL);
   }
 }
 try{
   for(const [dir,n,b] of changes){
     const file=path.join(dir,n),save=path.join(backup,dir===bank?'collector':'program',n);
     if(fs.existsSync(save))assert.equal(sha(fs.readFileSync(save)),sha(fs.readFileSync(file)));
     else assert(!fs.existsSync(file));
     write(file,b);applied.push([file,save]);
   }
   verify(program);
   for(const n of Object.keys(bankPins))assert.equal(sha(read(bank,n)),sha(read(source,'collector/'+n)));
 }catch(e){
   for(const [file,save] of applied.reverse()){
     if(fs.existsSync(save))write(file,fs.readFileSync(save));
     else fs.renameSync(file,path.join(backup,'new-'+path.basename(file)));
   }
   throw e;
 }
 console.log('Updated only program code. No Chrome storage or payment records touched.');
}
