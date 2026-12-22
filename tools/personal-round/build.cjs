'use strict';
// Assemble the offline app from pinned RC2 sources without changing the server.
// Fail closed if production modules change shape or a cloud dependency survives.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const rc2=path.join(root,'test-artifacts/dan-mart-rc2');
let dst=path.join(root,'test-artifacts/personal-kit');
function read(n){return fs.readFileSync(path.join(root,n),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');}
const ours=n=>read('tools/personal-round/'+n);
function put(name,data){
  const f=path.join(dst,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data);
}
const sub=(s,a,b)=>{assert.equal(s.split(a).length,2,'Unexpected RC2 source '+a);return s.replace(a,()=>b);};
function slice(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>=0&&j>i,a);return s.slice(i,j);}
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const pin={policy:'ab07ca8c14dcaf80e387be52145eeb481196decc',service:'59c823edf30783d832467af00c888ea41c66950c',
  intake:'f492e65661bf53ad5ac7cff56e9c81eb37c709f5',draw:'5bc093c13dc682b4257e69875d7640d2fa63bf0e',
  history:'eea2b07b1c6f1a245cd74f17f4f2c1168770c770',amount:'276e4979f460433980d2a86f629f48e44a6eeb41'};
function domain(){
  const sources={};
  for(const [k,hash] of Object.entries(pin)){
    const src=read('lib/dan-mart/'+k+'.cjs');
    assert.equal(crypto.createHash('sha1').update('blob '+Buffer.byteLength(src)+'\0'+src).digest('hex'),hash);
    sources[k]=src;
  }
  put('policy.cjs',sub(ours('policy.cjs'),'// INSERT_RC2_BANK_RULES',slice(sources.policy,'function official','function audit')));
  const wrap=(name,s)=>{
    s=sub(s,"require('./policy.cjs')","policy").replace("'../payment-claims'","'../lib/payment-claims'");
    s=sub(s,'module.exports={','return {');
    assert(!/firebase|checket-verify|https:|readFinalReceipt|verifyCheckEtPayment|BUCKET/.test(s));
    put('domain/'+name+'.cjs',"'use strict';\nmodule.exports=policy=>{\n"+s+"\n};\n");
  };
  wrap('draw',sources.draw);
  put('domain/amount.cjs',sources.amount);
  wrap('history',sub(sources.history,"require('./draw.cjs')","require('./draw.cjs')(policy)"));
  const intake=sources.intake;
  let source=intake.slice(0,intake.indexOf('const {parse}'))+
    "const {parse}=require('../app/parse.cjs');\nconst {fileType,amountFromText,TYPES,validSignature}=require('../lib/media.cjs');\n"+
    "const {extractReferenceFromReceipt}=require('../lib/cbe-receipt-reference');\n"+intake.slice(intake.indexOf('function identity'));
  source=sub(sub(source,'(deps.store||store)','deps.store'),'part,merge,store','part,merge');
  wrap('intake',source);
  let s=sources.service;
  s=s.slice(0,s.indexOf('const {verifyCheckEtPayment}'))+s.slice(s.indexOf('const result='));
  for(const dep of ['draw','intake'])s=sub(s,"require('./"+dep+".cjs')","require('./"+dep+".cjs')(policy)");
  s=sub(s,'(deps.read||readFinalReceipt)','deps.read');
  s=sub(s,'(deps.verify||verifyCheckEtPayment)','deps.verify');
  s=sub(s,"}else if(status!=='confirmed'){","}else if(status!=='confirmed'){\n        if(!deps.canVerify(row))return result(id,'unsubmitted');");
  wrap('service',s);
  put('lib/media.cjs',"'use strict';\n"+slice(read('api/customer/_receipt-upload.js'),'const MAX_IMAGE_BYTES','function badRequest')+
    slice(read('lib/yoas/receipt.cjs'),'function fileType','function quantityFor')+
    slice(read('lib/checket-private-receipt.js'),'function validSignature','async function readFinalReceipt')+
    'module.exports={fileType,amountFromText,TYPES,validSignature};\n');
  for(const n of ['lib/payment-claims.js','lib/cbe-auto-eligibility.js','lib/cbe-receipt-reference.js'])put(n,read(n));
  for(const n of ['device.cjs','image.cjs','normalize.ps1','parse.cjs'])put('app/'+n,read('tools/yoas-desktop/app/'+n));
  if(module!==require.main)return;
  for(const n of ['db.cjs','engine.cjs','server.cjs','launch.cjs','index.html','desk.css','desk.js','INSTALL.md','patch.cjs','personal.js']){
    if(fs.existsSync(path.join(__dirname,n)))put(n,ours(n));
  }
}
function dependencies(){
  // Copy only locked Windows runtime dependencies and licenses.
  const collected=new Map();
  function copy(name,from=root){
    let dir=from,src;
    while(dir!==path.dirname(dir)){
      const p=path.join(dir,'node_modules',name);
      if(fs.existsSync(path.join(p,'package.json'))){src=fs.realpathSync(p);break;}
      dir=path.dirname(dir);
    }
    assert(src,name);
    const meta=JSON.parse(fs.readFileSync(path.join(src,'package.json')));
    if(collected.has(name)){assert.equal(collected.get(name),meta.version);return;}
    collected.set(name,meta.version);
    fs.cpSync(src,path.join(dst,'node_modules',name),{recursive:true,filter:f=>
      !['node_modules','examples','tests','test','.git','.github','4.0.0_best_int'].includes(path.basename(f))&&
      !fs.lstatSync(f).isSymbolicLink()});
    for(const dep of Object.keys(meta.dependencies||{}))copy(dep,src);
  }
  for(const dep of ['sharp','@img/sharp-win32-x64','tesseract.js','@tesseract.js-data/eng'])copy(dep);
  for(const name of ['runtime/node.exe','runtime/LICENSE.txt']){
    const b=fs.readFileSync(path.join(rc2,name));
    assert.equal(sha(b),name.endsWith('exe')?'ba93f9a70bd86fce3ebbb39ec758501458453467aa92a34a0a3602d1e3fc2b9c':
      '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace');put(name,b);
  }
  for(const name of ['Core-LICENSE.txt','Tesseract-LICENSE.md','NOTICE.txt'])put('licenses/'+name,fs.readFileSync(path.join(rc2,'collector/vendor',name)));
}
async function cards(){
  const {chromium}=require('playwright'),browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1070,height:420}});
    const {refs,card}=require(path.join(dst,'engine.cjs'));
    const {extractReferenceFromReceipt}=require(path.join(dst,'lib/cbe-receipt-reference.js'));
    const {amountFromText}=require(path.join(dst,'lib/media.cjs'));
    for(const [ch,ref] of Object.entries(refs)){
      await page.setContent('<style>body{margin:0;font:52px/1.85 Arial;color:black;background:white}main{padding:16px 42px}b{display:block;padding:18px 42px;font:700 36px Arial;color:white;background:#853124}footer{font:30px Arial;padding:12px 42px;color:#853124}</style><b>TEST ONLY &nbsp; · &nbsp; FICTIONAL &nbsp; · &nbsp; '+ch.toUpperCase()+'</b><main>Reference '+ref+'<br>Amount: ETB 10.00</main><footer>NO MONEY TRANSFERRED &nbsp; / &nbsp; YOAS ROUND 4 &nbsp; / &nbsp; NO VALUE</footer>');
      put('cards/'+ch+'.png',await page.screenshot());
      let text='';
      const result=await extractReferenceFromReceipt({buffer:card(ch),mime:'image/png',bank:'cbe',onText:t=>text=t});
      console.log(ch,result.reference,amountFromText(text));
      assert.equal(result.reference,ref);assert.equal(amountFromText(text),1000);
    }
  }finally{await browser.close();}
}
async function build(){
  domain();
  if(!process.argv.includes('--quick')){dependencies();await cards();}
  if(fs.existsSync(path.join(__dirname,'reader-build.cjs')))require('./reader-build.cjs')({put,sub,ours,read,rc2});
  const cmd='@echo off\r\ncd /d "%~dp0"\r\n"runtime\\node.exe" --no-warnings launch.cjs ';
  for(const [f,op] of Object.entries({Start:'open',Install:'install',Check:'check','Enable-startup':'enable','Disable-startup':'disable'}))
    put(f+'.cmd',cmd+op+'\r\nif errorlevel 1 pause\r\n'+(op==='open'?'':'if not errorlevel 1 pause\r\n'));
  const list=fs.readdirSync(dst,{recursive:true}).filter(n=>fs.statSync(path.join(dst,n)).isFile()&&n!=='SHA256SUMS.txt');
  put('SHA256SUMS.txt',list.sort().map(n=>sha(fs.readFileSync(path.join(dst,n)))+'  '+n.replaceAll('\\','/')).join('\n')+'\n');
  console.log('Kit files',list.length);
}
module.exports={buildDomain:folder=>{dst=folder;domain();}};
if(require.main===module)build().catch(e=>{console.error(e);process.exitCode=1;});
