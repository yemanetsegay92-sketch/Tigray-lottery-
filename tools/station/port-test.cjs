'use strict';
// Disposable copy only. Never contend with the existing paired desktop.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const src=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
require(path.join(src,'launch.cjs')).verify(src);
fs.mkdirSync(out);fs.cpSync(src,out,{recursive:true});
const files=fs.readdirSync(out,{recursive:true}).filter(f=>fs.statSync(path.join(out,f)).isFile()&&f!=='SHA256SUMS.txt');
let applied=0;
for(const n of files.filter(n=>/^(reader|collector|server\.cjs)/.test(n)&&!n.includes('vendor')&&/\.(js|cjs|json)$/.test(n))){
  const f=path.join(out,n),v=fs.readFileSync(f,'utf8'),s=v.replaceAll('49751','49951').replaceAll('49752','49952');
  if(v!==s){fs.writeFileSync(f,s);applied++;}
}
console.log('Test ports only',applied);
fs.writeFileSync(path.join(out,'SHA256SUMS.txt'),files.sort().map(n=>crypto.createHash('sha256').update(fs.readFileSync(path.join(out,n))).digest('hex')+'  '+n.replaceAll('\\','/')).join('\n')+'\n');