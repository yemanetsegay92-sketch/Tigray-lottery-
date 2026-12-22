'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const root=path.resolve(__dirname,'../..'), test=path.join(root,'test-artifacts');
const src=path.join(test,'personal-kit'), bank=path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension');
const dest=path.join(test,'station-'+process.argv[2]);
assert(process.argv[2]&&/^[a-z0-9-]+$/.test(process.argv[2]));
fs.mkdirSync(dest);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
const put=(n,b)=>{const f=path.join(dest,n);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b)};
const manifest=fs.readFileSync(path.join(src,'SHA256SUMS.txt'));
assert.equal(hash(manifest),'30e5b33fcfd49a7db92a71cb5eb20ca3d516a78f0aedf14affcb7bd17db670f5');
for(const line of manifest.toString().trim().split(/\r?\n/)){
  const [h,n]=line.split('  '),b=fs.readFileSync(path.join(src,n));assert.equal(hash(b),h,n);
  if(!['patch.cjs','personal.js','INSTALL.md','launch.cjs'].includes(n))put(n,b);
}
const names='bank.js collector.js dashboard.html dashboard.js ledger.js manifest.json match.js monitor.js offscreen.html offscreen.js parser.js personal.js popup.html popup.js receipt.js store.js ui.css'.split(' ');
for(const n of 'Core-LICENSE.txt eng.traineddata.gz LICENSE NOTICE.txt pdf.min.mjs pdf.worker.min.mjs tesseract-core-lstm.wasm.js Tesseract-LICENSE.md tesseract.min.js tesseract.min.js.LICENSE.txt worker.min.js worker.min.js.LICENSE.txt'.split(' '))names.push('vendor/'+n);
for(const n of 'FoxitDingbats.pfb FoxitFixed.pfb FoxitFixedBold.pfb FoxitFixedBoldItalic.pfb FoxitFixedItalic.pfb FoxitSerif.pfb FoxitSerifBold.pfb FoxitSerifBoldItalic.pfb FoxitSerifItalic.pfb FoxitSymbol.pfb LiberationSans-Bold.ttf LiberationSans-BoldItalic.ttf LiberationSans-Italic.ttf LiberationSans-Regular.ttf LICENSE_FOXIT LICENSE_LIBERATION'.split(' '))names.push('vendor/standard_fonts/'+n);
for(const n of names){const f=path.join(bank,n);assert(fs.lstatSync(f).isFile());put('collector/'+n,fs.readFileSync(f))}
const mod=(n,f)=>put(n,f(read(path.join(dest,n))));
mod('db.cjs',s=>s.replace("const ID='YOAS-Test-Round-4'","const ID='YOAS-Round4-Station'"));
mod('server.cjs',s=>s.replace("path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension')","path.join(__dirname,'collector')"));
mod('index.html',s=>s.replace('YOAS-Test-Round-4','YOAS Round 4 · Local test').replace('In My test, reload the existing CBE collector once after the update.', 'Only on a clean authorized test station, load the collector folder next to reader. Never load a second collector.'));
let l=read(path.join(src,'launch.cjs'));
l=l.slice(0,l.indexOf('const collector='))+l.slice(l.indexOf('const hash='));
l=l.slice(0,l.indexOf('   if(fs.existsSync(collector))'))+l.slice(l.indexOf("   shortcut('Programs')"));
l=l.replace("   shortcut('Programs');", "   if(!process.env.YOAS_TEST_NO_LINKS){shortcut('Programs');shortcut('Desktop');shortcut('Desktop',false,true)}")
.replace('function shortcut(type,disable=false)','function shortcut(type,disable=false,stop=false)')
.replace("const n=ID+(startup?' worker':'')", "const n=ID+(startup?' worker':stop?' Stop':' Start')")
.replace("startup?'background':'open'", "startup?'background':stop?'stop':'open'")
.replace("assert(['open','background'].includes(action));", "assert(['open','background','stop'].includes(action));")
.replace(" if(!await running(key)){",read(path.join(__dirname,'stop.txt'))+"\n if(!await running(key)){");
put('launch.cjs',l);
for(const [cmd,op] of [['Start','open'],['Stop','stop'],['Enable-startup','enable'],['Disable-startup','disable']]){
 put(cmd+'.cmd','@echo off\r\ncd /d "%LOCALAPPDATA%\\YOAS-Round4-Station\\program" || (echo Run Install.cmd first. & pause & exit /b 1)\r\n"runtime\\node.exe" --no-warnings launch.cjs '+op+'\r\nif errorlevel 1 pause\r\n');
}
put('READ ME FIRST.txt',read(path.join(__dirname,'quick.txt')).replace(/\n/g,'\r\n'));
require('./update.cjs')({root,dest,mod,put,read,bank});
const files=fs.readdirSync(dest,{recursive:true}).filter(n=>fs.statSync(path.join(dest,n)).isFile()).sort();
const sums=files.map(n=>{
 assert(!/\.dpapi|\.sqlite|\.db$|\.pem$|\.key$|\.env$|\.log$|cookies|login data|station\.json|\.pfx$|profile\.json/i.test(n),n);
 const b=fs.readFileSync(path.join(dest,n));
 if(/\.(js|cjs|json|txt|cmd|html|ps1)$/i.test(n)&&!n.startsWith('node_modules')&&!n.includes('vendor'))assert(!/C:\\Users\\yeman|-----BEGIN .*PRIVATE KEY|\b1\d{8}8013\b|\b251[79]\d{8}\b|[0-9]{9,11}:AA[A-Za-z0-9_-]{30}/i.test(b.toString()),n);
 return hash(b)+'  '+n.replaceAll('\\','/');
}).join('\n')+'\n';
put('SHA256SUMS.txt',sums);console.log(files.length,hash(sums));
