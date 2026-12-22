'use strict';
// Reversible in-place update to the exact locally inspected collector sources.
// No Chrome data directories or account records are opened by this installer.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {assert}=require('./db.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const names=['manifest.json','popup.html','ledger.js','receipt.js','parser.js','bank.js','store.js','monitor.js'];
const read=(dir,f)=>fs.readFileSync(path.join(dir,f),'utf8');
function prepare(dir){
  assert(!fs.lstatSync(dir).isSymbolicLink()&&!fs.existsSync(path.join(dir,'personal.js')));
  for(const n of names)assert(fs.lstatSync(path.join(dir,n)).isFile());
  assert(hash(names.map(n=>hash(read(dir,n))).join('|'))==='b8928c8e102bbebd2ee0f7a2bfbe4be89dbf49e0c276d4738a87aa513c0a7c1f','Collector differs. Recheck first.');
  const sub=(s,a,b)=>{assert(s.split(a).length===2);return s.replace(a,()=>b);};
  const manifest=JSON.parse(read(dir,'manifest.json'));manifest.version='0.3.3';
  const csp=manifest.content_security_policy;
  csp.extension_pages=sub(csp.extension_pages,'http://127.0.0.1:49749','http://127.0.0.1:49749 http://127.0.0.1:49751');
  const html=sub(read(dir,'popup.html'),'</main>',
    '<details><summary>Personal Round 4 · local test</summary><p>Use only your existing armed account. New credits only.</p><input id="yCode" type="password" placeholder="Personal test code"><button id="yPair">Pair personal test</button><button id="yOff">Disconnect test</button><p id="yNote"></p></details></main><script src="personal.js"></script>').replace('0.3.1','0.3.3');
  let ledger=sub(read(dir,'ledger.js'),'Bank.background({...r.job,',
    'Bank.background({...r.job,y4:await self.y4Wanted(r).catch(()=>false),');
  ledger=sub(ledger,'const patch=Book.settle(latest,key,outcome);',
    'const patch=Book.settle(latest,key,outcome);\n          await self.y4Evidence(latest,r,outcome,patch).catch(()=>{});');
  ledger+="\nimportScripts('personal.js');\n";
  const receipt=sub(read(dir,'receipt.js'),"return {details:{...(job.tail==='8013'?",
    "return {...(job.y4?{y4:dmEvidence(d,get,when,currency)}:{}),details:{...(job.tail==='8013'?");
  return {'personal.js':read(__dirname,'personal.js'),'popup.html':html,'receipt.js':receipt,'ledger.js':ledger,
    'manifest.json':JSON.stringify(manifest,null,2)};
}
function patch(dir,backup){
  const changes=prepare(dir);
  fs.mkdirSync(backup);
  for(const [n,v] of Object.entries(changes)){
    if(n!=='personal.js')fs.copyFileSync(path.join(dir,n),path.join(backup,n),fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(dir,n+'.y4-tmp'),v,{flag:'wx',flush:true});
  }
  fs.writeFileSync(path.join(backup,'patched.json'),JSON.stringify(Object.fromEntries(Object.entries(changes).map(([k,v])=>[k,hash(v)]))));
  for(const n of Object.keys(changes))fs.renameSync(path.join(dir,n+'.y4-tmp'),path.join(dir,n));
}
module.exports={patch,prepare};
