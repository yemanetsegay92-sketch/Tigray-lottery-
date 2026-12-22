'use strict';
// Patch the installed 0.3.3 collector in place. No profile or Chrome APIs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const digest=f=>sha(fs.readFileSync(f));
const packageDir=path.dirname(require.resolve('pdfjs-dist/package.json'));
const source=path.join(packageDir,'standard_fonts');
const target=path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension');
const original='27c02044d6e8bea6380180058adc547bb96836e6fa0af06781b1918301487b39';
const param="standardFontDataUrl:chrome.runtime.getURL('vendor/standard_fonts/'),";
const libs={'pdf.min.mjs':'343b4166b06716a55a8f87175b83223cb1a9ab701eb8a96b2577509d47fbaf4a',
 'pdf.worker.min.mjs':'dbcae78a691b3c501508f74b774c6066a57a14a76cefdc9e25ad86b651bb75d5'};
function checkSources(dir){
 assert.equal(require('pdfjs-dist/package.json').version,'5.4.296');
 for(const [name,hash] of Object.entries(libs)){
   assert.equal(digest(path.join(packageDir,'build',name)),hash);
   assert.equal(digest(path.join(dir,'vendor',name)),hash);
 }
 const files=fs.readdirSync(source).sort();
 assert.equal(files.filter(n=>/\.(ttf|pfb)$/.test(n)).length,14);
 assert(files.includes('LICENSE_FOXIT')&&files.includes('LICENSE_LIBERATION')&&files.length===16);
 assert(files.every(n=>fs.lstatSync(path.join(source,n)).isFile()));
 return files;
}
function install(dir,backup){
 const files=checkSources(dir);
 const off=path.join(dir,'offscreen.js'),dest=path.join(dir,'vendor/standard_fonts');
 assert(fs.lstatSync(off).isFile()&&fs.lstatSync(path.dirname(dest)).isDirectory());
 const before=fs.readFileSync(off,'utf8');
 const patch=before.includes(param)?before:before.replace('useWorkerFetch:false,','useWorkerFetch:false,\n    '+param);
 assert.equal(sha(patch.replace('\n    '+param,'')),original);
 assert(patch.includes(param));
 if(!fs.existsSync(backup))fs.mkdirSync(backup,{recursive:true});
 const saved=path.join(backup,'offscreen.js');
 if(!fs.existsSync(saved))fs.writeFileSync(saved,patch.replace('\n    '+param,''),{flag:'wx',flush:true});
 assert.equal(digest(saved),original);
 if(!fs.existsSync(dest))fs.mkdirSync(dest);
 assert(fs.lstatSync(dest).isDirectory());
 for(const f of files){
   const to=path.join(dest,f),from=path.join(source,f);
   if(!fs.existsSync(to))fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
   assert(fs.lstatSync(to).isFile());assert.equal(digest(to),digest(from));
 }
 if(before!==patch){
   assert.equal(digest(off),original);
   fs.writeFileSync(off+'.font-update',patch,{flag:'wx',flush:true});
   fs.renameSync(off+'.font-update',off);
 }
 assert.equal(digest(off),sha(patch));
 console.log('PDF.js 5.4.296 verified. Installed 14 standard fonts and two licenses. No manifest, ledger or preferences changes.');
}
if(require.main===module){
 assert.equal(process.argv[2],'--apply');
 assert.equal(JSON.parse(fs.readFileSync(path.join(target,'manifest.json'))).version,'0.3.3');
 install(target,path.join(process.env.LOCALAPPDATA,'YOAS-Test-Round-4/previous-offscreen-033'));
}
module.exports={target,install,param,checkSources};
