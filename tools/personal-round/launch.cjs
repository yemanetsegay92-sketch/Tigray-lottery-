'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFileSync}=require('node:child_process');
const {assert,ID}=require('./db.cjs');
const {powershell}=require('./app/image.cjs');
const {home,base,ticket,loginKey,health}=require('./server.cjs');
const dir=path.join(home(),'program');
const collector=path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension');
const backup=path.join(home(),'previous-collector-032');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function verify(folder){
 const names=new Set();
 for(const line of fs.readFileSync(path.join(folder,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/)){
   const [digest,n]=line.split('  '),file=path.resolve(folder,n);
   assert(file.startsWith(path.resolve(folder)+path.sep)&&!n.includes('..')&&fs.lstatSync(file).isFile()&&
    hash(fs.readFileSync(file))===digest,'Check failed for '+n);
   names.add(n);
 }
 for(const n of fs.readdirSync(folder,{recursive:true})){
   const entry=fs.lstatSync(path.join(folder,n));
   assert(!entry.isSymbolicLink()&&(!entry.isFile()||n==='SHA256SUMS.txt'||names.has(n.replaceAll('\\','/'))),'Extra file '+n);
 }
 console.log('Verified',names.size,'files');
}
function ps(script,env={}){
 return execFileSync(powershell,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+script],
    {env:{...process.env,...env},windowsHide:true,encoding:'utf8'}).trim();
}
function shortcut(type,disable=false){
 const startup=type==='Startup';
 const n=ID+(startup?' worker':'')+'.lnk';
 const file=path.join(ps("[Environment]::GetFolderPath('"+type+"')"),n);
 if(disable){
   if(fs.existsSync(file)){
     assert(ps('(New-Object -ComObject WScript.Shell).CreateShortcut($env:YOAS_LINK).TargetPath',{YOAS_LINK:file})===
        path.join(dir,'runtime/node.exe'));
     fs.unlinkSync(file);
   }return;
 }
 const target=path.join(dir,'runtime/node.exe');
 ps('$w=New-Object -ComObject WScript.Shell;$s=$w.CreateShortcut($env:YOAS_LINK);'+
   'if($s.TargetPath -and $s.TargetPath -ne $env:YOAS_EXE){throw "Shortcut conflict"};'+
   '$s.TargetPath=$env:YOAS_EXE;$s.Arguments="--no-warnings launch.cjs '+(startup?'background':'open')+'";'+
   '$s.WorkingDirectory=$env:YOAS_DIR;$s.WindowStyle=7;$s.Save()',
   {YOAS_LINK:file,YOAS_DIR:dir,YOAS_EXE:target});
 console.log('Created',file);
}
async function running(key){
 try{
   const challenge=crypto.randomBytes(16).toString('hex');
   const response=await fetch(base+'/health',{headers:{'X-Worker-Check':challenge},signal:AbortSignal.timeout(2000),redirect:'error'});
   if(!response.ok)return false;
   const value=await response.json();
   return value.app===ID&&value.signature===health(key,challenge);
 }catch{return false;}
}
async function main(){
 assert(process.platform==='win32'&&process.arch==='x64'&&process.versions.node.startsWith('24.'));
 const action=process.argv[2];
 verify(__dirname);
 if(action==='check')return;
 if(action==='install'){
   fs.mkdirSync(home(),{recursive:true});
   if(path.resolve(dir)!==__dirname){
     if(!fs.existsSync(dir))fs.cpSync(__dirname,dir,{recursive:true,errorOnExist:true,force:false});
     assert(hash(fs.readFileSync(path.join(dir,'SHA256SUMS.txt')))===hash(fs.readFileSync(path.join(__dirname,'SHA256SUMS.txt'))),
       'Different installation present. Keep data and review before upgrading.');
     verify(dir);
   }
   if(fs.existsSync(collector)){
     if(!fs.existsSync(backup))require('./patch.cjs').patch(collector,backup);
     const applied=JSON.parse(fs.readFileSync(path.join(backup,'patched.json')));
     for(const [n,h] of Object.entries(applied))assert(hash(fs.readFileSync(path.join(collector,n)))===h,'Collector changed. Review before proceeding.');
     console.log('Existing collector source updated. Reload it only in the verified profile. No profile storage changes.');
   }else console.log('No existing collector at the approved path. No collector installed.');
   shortcut('Programs');
   console.log('Installed for this Windows user. Run the Start menu shortcut or Start.cmd in',dir);
   return;
 }
 assert(path.resolve(dir)===__dirname,'Use Install.cmd once, then the installed Start menu shortcut.');
 if(['enable','disable'].includes(action)){
   shortcut('Startup',action==='disable');return;
 }
 assert(['open','background'].includes(action));
 const key=loginKey(home());
 if(!await running(key)){
   const p=spawn(process.execPath,['--no-warnings',path.join(dir,'server.cjs')],{windowsHide:true,detached:true,
      cwd:dir,stdio:'ignore'});p.unref();
   for(let i=0;i<40&&!await running(key);i++)await new Promise(ok=>setTimeout(ok,350));
   assert(await running(key),'Unable to start local worker. Check ports 49751 and 49752.');
 }
 if(action==='open')ps('Start-Process -FilePath $env:YOAS_DESK_URL',{YOAS_DESK_URL:base+'/#'+ticket(key)});
 console.log('Private local worker ready. No public checkout or cloud changes.');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verify};
