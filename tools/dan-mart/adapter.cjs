'use strict';
// Used by the installer for an existing unpacked extension and by the portable
// kit builder. Only these source files change. Browser storage stays in place.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const get=(dir,n)=>fs.readFileSync(path.join(dir,n),'utf8').replace(/^\uFEFF/,'');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Unrecognized collector source');return s.replace(a,()=>b);};
function overlay(dir,portable=false){
  const manifest=JSON.parse(get(dir,'manifest.json'));
  if(portable&&manifest.version==='0.3.2'&&get(dir,'collector.js')===get(__dirname,'collector.js')){
    manifest.name='YOAS · Dan Mart 4 · CBE station';manifest.action.default_title=manifest.name;
    return {'collector.js':get(dir,'collector.js'),'receipt.js':get(dir,'receipt.js'),'popup.html':get(dir,'popup.html'),
      'ledger.js':replace(get(dir,'ledger.js'),"if(!/^\\d{4}$/.test(m.tail)","if (m.tail!=='8013'"),
      'manifest.json':JSON.stringify(manifest,null,2)};
  }
  if(manifest.version!=='0.3.1'||manifest.background?.service_worker!=='ledger.js'||
    !manifest.name.includes('CBE Payment Collector'))throw Error('Requires the reviewed YOAS CBE 0.3.1');
  if(portable){manifest.name='YOAS · Dan Mart 4 · CBE station';manifest.action.default_title=manifest.name;}
  manifest.version='0.3.2';
  manifest.content_security_policy.extension_pages=replace(manifest.content_security_policy.extension_pages,
    "connect-src 'self'","connect-src 'self' http://127.0.0.1:49749");
  let receipt=replace(get(dir,'receipt.js'),'return {details:{ft:refs[0],',
    "return {details:{...(job.tail==='8013'?{dm:dmEvidence(d,get,when,currency)}:{}),ft:refs[0],");
  // Keep original parsing, retry and account locking for every existing bank.
  // Text-only evidence still cannot assert a successful full bank transaction.
  receipt+='\n'+get(__dirname,'receipt-fields.js');
  let ledger=get(dir,'ledger.js');
  if(portable)ledger=replace(ledger,"if(!/^\\d{4}$/.test(m.tail)","if (m.tail!=='8013'");
  ledger+="\nimportScripts('collector.js');\n";
  const popup=replace(get(dir,'popup.html'),'</main>',
    '<hr><details><summary>Dan Mart 4 · optional</summary><p>Only the authorized collector ending 8013. New credits only.</p><input type="password" id="dmCode" placeholder="Local station code"><button id="dmPair">Pair station</button><button id="dmStop">Disconnect ledger</button><p id="dmNote"></p></details></main><script src="collector.js"></script>');
  return {'collector.js':get(__dirname,'collector.js'),'receipt.js':receipt,'popup.html':popup,'ledger.js':ledger,
    'manifest.json':JSON.stringify(manifest,null,2)};
}
function upgrade(dir,expected){
  const changes=overlay(dir);
  if(!expected||expected!==fingerprint(dir))throw Error('Source changed. Review before applying.');
  const backup=path.join(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4','collector-backup-'+expected.slice(0,12));
  if(fs.existsSync(path.join(dir,'collector.js')))throw Error('An adapter exists. Review manually.');
  fs.mkdirSync(path.dirname(backup),{recursive:true});fs.mkdirSync(backup);
  const originals={};
  for(const name of Object.keys(changes)){
    const src=path.join(dir,name);
    if(name==='collector.js')continue;
    if(!fs.lstatSync(src).isFile())throw Error('Non-file source');
    fs.copyFileSync(src,path.join(backup,name),fs.constants.COPYFILE_EXCL);
    originals[name]=hash(fs.readFileSync(src));
  }
  fs.writeFileSync(path.join(backup,'originals.json'),JSON.stringify(originals,null,2));
  for(const [name,source] of Object.entries(changes)){
    const dest=path.join(dir,name);
    if(originals[name]&&hash(fs.readFileSync(dest))!==originals[name])throw Error('Changed while installing');
    fs.writeFileSync(dest+'.dm4-new',source,{flag:'wx',flush:true});
    fs.renameSync(dest+'.dm4-new',dest);
  }
  console.log('Upgraded the authorized unpacked source. Original files saved in',backup);
}
function fingerprint(dir){
 return hash(['manifest.json','popup.html','ledger.js','receipt.js','parser.js','bank.js','store.js','monitor.js']
   .map(n=>hash(fs.readFileSync(path.join(dir,n)))).join('|'));
}
if(require.main===module){
 const dir=path.resolve(process.argv[2]);
 if(process.argv[3]==='--upgrade')upgrade(dir,process.argv[4]);
 else console.log(fingerprint(dir));
}
module.exports={overlay,fingerprint};
