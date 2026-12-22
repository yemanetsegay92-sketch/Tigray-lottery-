'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const here=__dirname,root=path.resolve(here,'../..'),art=path.join(root,'test-artifacts'),dest=path.resolve(process.argv[2]),app=path.join(dest,'Station');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>fs.readFileSync(f);
function put(n,data){const file=path.join(dest,n);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data,{flag:'wx'})}
function copy(n,f){const data=read(f);put(n,data)}
function stage(n,data){put('Station/'+n,data)}
const old=path.join(art,'dan-mart-rc2'),latest=path.join(art,'station-roles');
assert(!fs.existsSync(dest));
for(const dir of [old,latest]){
 const manifest=read(path.join(dir,'SHA256SUMS.txt')).toString().trim().split(/\r?\n/);
 for(const line of manifest){
   let [sum,n]=line.split('  ');
   if(!(dir===old?/^(reader|collector|runtime)\//:/^collector\/(parser.js|offscreen.js|vendor\/standard_fonts\/)/).test(n))continue;
   assert(/^[\w./-]+$/.test(n)&&!n.includes('..'));
   if(dir===old&&['collector/parser.js','collector/offscreen.js'].includes(n))continue;
   const b=read(path.join(dir,n));assert.equal(hash(b),sum,n);
   if(n==='collector/manifest.json'){const m=JSON.parse(b);m.version='0.3.6';stage(n,JSON.stringify(m,null,2));continue}
   if(n==='collector/ledger.js'){stage(n,b.toString().replace(/m\.tail!=='.{4}'/,"!/^\\d{4}$/.test(m.tail)"));continue}
   if(n==='collector/receipt.js'){stage(n,b.toString().replace(/\.\.\.\(job.tail==='\d{4}'\?\{dm:dmEvidence\(d,get,when,currency\)\}:\{\}\)/,'dm:dmEvidence(d,get,when,currency)'));continue}
   if(n==='collector/popup.html'){stage(n,b.toString().replace(/Only the authorized collector ending \d{4}\./,'Verify the receiving account.').replace('<input type="password" id="dmCode"', '<input type="password" autocomplete="off" id="dmAccount" placeholder="Full verified CBE account"><input type="password" id="dmCode"').replace(/0\.3\.[1-4]/g,'0.3.6'));continue}
   if(['collector/store.js','collector/monitor.js','collector/dashboard.js','collector/collector.js'].includes(n)){
     stage(n,read(path.join(here,n==='collector/collector.js'?'collector.js':n)));continue;
   }
   stage(n,b);
 }
}
assert.equal(hash(read(path.join(app,'runtime/node.exe'))),'ba93f9a70bd86fce3ebbb39ec758501458453467aa92a34a0a3602d1e3fc2b9c');
assert.equal(hash(read(path.join(app,'collector/parser.js'))),'080e6b75423f0a3fad623d10e022fc7f09d71a6cf5a7d1355b077cecf4ccda5b');
assert(read(path.join(app,'collector/offscreen.js')).toString().includes('standardFontDataUrl'));
for(const f of ['device.cjs','image.cjs','normalize.ps1','inbox.cjs','parse.cjs','store.cjs','sync.cjs'])stage('yoas-desktop/app/'+f,read(path.join(root,'tools/yoas-desktop/app',f)));
for(const f of ['relay.cjs','check.cjs','startup.cjs'])stage('dan-mart/'+f,read(path.join(here,f)));
for(const n of ['manifest.json','bridge.js','worker.js'])stage('operator/'+n,read(path.join(here,'operator',n)));
put('Install-Operator.cmd',read(path.join(here,'Install-Operator.cmd')).toString().replace(/\r?\n/g,'\r\n'));
const url='https://www.tigraylottery.com/admin/dan-mart';
const login='[InternetShortcut]\r\nURL='+url+'\r\n';
put('Dan Mart Login.url',login);stage('Login.url',login);
put('Previously Sold Tickets.csv','\uFEFFname,phone,ticket,reference,saleDate\r\n');
copy('START HERE.html',path.join(here,'guide.html'));put('General Manager.url','[InternetShortcut]\r\nURL=https://www.tigraylottery.com/admin/general\r\n');
const cmd='@echo off\r\nsetlocal\r\ncd /d "%~dp0" || exit /b 1\r\n';
const check='"runtime\\node.exe" dan-mart\\check.cjs || (pause & exit /b 1)\r\n';
for(const [name,op] of Object.entries({Pair:'relay.cjs --pair',Start:'relay.cjs --run',Stop:'relay.cjs --stop',Enroll:'relay.cjs --enroll','Telegram-enroll':'relay.cjs --telegram-enroll','Enable-startup':'startup.cjs Enable','Disable-startup':'startup.cjs Disable',Check:'startup.cjs Check'})){
 stage(name+'.cmd',cmd+check+'"runtime\\node.exe" --no-warnings dan-mart\\'+op+'\r\nif errorlevel 1 echo Action unavailable. Check enrollment and authorization.\r\npause\r\n');
}
const list=dir=>fs.readdirSync(dir,{recursive:true}).filter(n=>fs.statSync(path.join(dir,n)).isFile()).sort().map(n=>{
 const b=read(path.join(dir,n));assert(!/\.dpapi|\.sqlite|\.db$|\.pem$|\.key$|\.env$|\.log$|cookies|login data|station\.json|\.pfx$|profile\.json|\.sealed/i.test(n),n);
 if(n.endsWith('LICENSE.txt')&&n.includes('runtime'))assert.equal(hash(b),'5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace');else if(!n.includes('vendor')&&n!=='node.exe'&&!n.endsWith('node.exe'))assert(!/[\w.]+@gmail\.com|C:\\Users\\yeman|-----BEGIN .*PRIVATE KEY|\b1\d{8}8013\b|\b251[79]\d{8}\b|[0-9]{9,11}:AA[A-Za-z0-9_-]{30}|49751/i.test(b.toString()),n);
 return hash(b)+'  '+n.replaceAll('\\','/');
}).join('\n');
stage('SHA256SUMS.txt',list(app));
put('Install.cmd',cmd+'cd Station || exit /b 1\r\n'+check+'set "dst=%LOCALAPPDATA%\\DanMart4\\Station"\r\nif exist "%dst%" (echo Existing installation preserved. Check the installed version before updating. & pause & exit /b 1)\r\nrobocopy . "%dst%" /E /R:1 /W:1 /XJ >nul\r\nif errorlevel 8 (echo Copy failed & pause & exit /b 1)\r\ncd /d "%dst%" || exit /b 1\r\n'+check+'powershell.exe -NoProfile -Command "$s=New-Object -ComObject WScript.Shell; $d=Join-Path ([Environment]::GetFolderPath(\'Desktop\')) \'Dan Mart Round 4\'; [void][IO.Directory]::CreateDirectory($d); foreach($name in @(\'Pair.cmd\',\'Login.url\',\'Check.cmd\',\'Enroll.cmd\',\'Telegram-enroll.cmd\',\'Start.cmd\',\'Stop.cmd\',\'Enable-startup.cmd\',\'Disable-startup.cmd\')){ $l=$s.CreateShortcut((Join-Path $d ($name.Split(\'.\')[0]+\'.lnk\'))); $l.TargetPath=Join-Path $env:dst $name; $l.WorkingDirectory=$env:dst; $l.Save() }"\r\nif errorlevel 1 (echo Desktop shortcuts unavailable. Open the installed folder below.)\r\necho Installed in "%dst%". No account has been connected.\r\npause\r\n');

const sums=list(dest);put('USB-SHA256.txt',sums);console.log('Verified file list',sums.split('\n').length,hash(sums));
