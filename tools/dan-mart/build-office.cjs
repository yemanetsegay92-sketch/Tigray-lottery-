'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib'),assert=require('assert/strict');
const root=path.resolve(__dirname,'../..');
process.chdir(root);
require('./commission-admin.cjs');require('./office-stations.cjs');
const files={};
for(const f of Object.keys(require.cache)){
 const n=path.relative(root,f).replaceAll('\\','/');
 if(n.startsWith('lib/')||n.startsWith('tools/dan-mart/')&&f!==__filename)files[n]=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
}
files['tools/dan-mart/office-admin.cjs']=fs.readFileSync('tools/dan-mart/office-admin.cjs','utf8').replace(/\r\n/g,'\n');
const lock=require('../../package-lock.json'),p=lock.packages;
const deps={'firebase-admin':p['node_modules/firebase-admin'].version,'@google-cloud/firestore':p['node_modules/@google-cloud/firestore'].version};
const needed={'':{dependencies:deps}};
function add(parent,k){
 let dir=parent;
 while(true){
  const id=(dir?dir+'/':'')+'node_modules/'+k;
  if(p[id]){
   if(needed[id])return;
   const pkg=needed[id]=p[id];assert(pkg.integrity&&pkg.resolved.startsWith('https://registry.npmjs.org/'));
   for(const key of Object.keys({...pkg.dependencies,...pkg.optionalDependencies}))add(id,key);
   return;
  }
  if(!dir)throw Error(k);
  dir=dir.split('/node_modules/').slice(0,-1).join('/node_modules/');
 }
}
for(const k of Object.keys(deps))add('',k);
files['package.json']=JSON.stringify({private:true,dependencies:deps});
files['package-lock.json']=JSON.stringify({lockfileVersion:3,requires:true,packages:needed});
const archive=zlib.gzipSync(JSON.stringify(files)).toString('base64');
const output="'use strict';\nconst fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');\nif(+process.versions.node.split('.')[0]<20)throw Error('Use Node 20 or newer in Google Cloud Shell.');\nconst dir=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-owner-'));\ntry{\n const files=JSON.parse(require('zlib').gunzipSync(Buffer.from('"+archive+"','base64')));\n for(const [file,data] of Object.entries(files)){\n   const f=path.resolve(dir,file);if(!f.startsWith(dir+path.sep))throw Error('Invalid installer');\n   fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data,{mode:0o600,flag:'wx'});\n }\n console.log('Preparing secure first administrator setup. Wait for the installer account prompt.');\n cp.execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund','--loglevel=error'],{cwd:dir,stdio:'inherit'});\n const result=cp.spawnSync(process.execPath,['tools/dan-mart/office-admin.cjs'],{cwd:dir,stdio:'inherit'});\n process.exitCode=result.status??1;\n}finally{fs.rmSync(dir,{recursive:true,force:true})}\n";
const dest=path.resolve(process.argv[2]);fs.mkdirSync(dest,{recursive:true});
const file=path.join(dest,'dm4-owner.cjs');fs.writeFileSync(file,output);
const sum=crypto.createHash('sha256').update(output).digest('hex');
const cmd="cd ~ && echo '"+sum+"  dm4-owner.cjs' | sha256sum -c - && node dm4-owner.cjs";
const html=fs.readFileSync('tools/dan-mart/owner-guide.html','utf8').replace('CLOUD_COMMAND',cmd.replaceAll('&','&amp;'));
fs.writeFileSync(path.join(dest,'FIRST ADMIN.html'),html);
console.log(sum,Object.keys(files).length,Object.keys(needed).length);