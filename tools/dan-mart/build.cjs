'use strict';
// Assemble only source and licensed vendor libraries. Do not package extension
// profiles, Telegram pairings, staff lists, messages, browser data or receipts.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const inbox=path.resolve(process.argv[2]||path.join(root,'..','YOAS Milestone 6','reader'));
const bank=path.resolve(process.argv[3]||path.join(process.env.USERPROFILE,'Downloads','YOAS-CBE-PC','extension'));
const buildId=process.argv[4]||'dan-mart';
if(!/^[a-z0-9-]{1,48}$/.test(buildId))throw Error('Invalid build label');
const folder=path.join(root,'test-artifacts',buildId);
const read=(dir,file)=>fs.readFileSync(path.join(dir,file),'utf8').replace(/^\uFEFF/,'');
function write(file,data){
  const target=path.join(folder,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,data,{flag:'wx'});
}
function checked(s,a,b){
  if(!s.includes(a))throw Error('Unexpected extension source. Review before building.');
  return s.replace(a,()=>b);
}
function build(){
  const w=JSON.parse(read(inbox,'manifest.json')),c=JSON.parse(read(bank,'manifest.json'));
  if(w.version!=='6.1.1'||!['0.3.1','0.3.2'].includes(c.version))throw Error('Unreviewed source version');
  if(fs.existsSync(folder))throw Error('Use a clean artifact directory. An earlier build exists.');
  delete w.key;delete c.key;w.version='6.2.0';
  w.name='YOAS · Dan Mart 4 · direct chats';w.description='Authorized visible sessions. Intake only.';
  w.action.default_title='Dan Mart station pairing';
  write('reader/manifest.json',JSON.stringify(w,null,2));
  write('reader/worker.js',checked(checked(read(inbox,'worker.js'),'49746','49749'),"'pulse','detach'","'pulse','unread','detach'"));
  let source=read(inbox,'reader.js');
  source=checked(source,"meta.instance+'|'+(stable||crypto.randomUUID())",
    "channel+'|'+(stable||crypto.randomUUID())");
  source=checked(source,'const part={text:txt};','const part={text:txt,sentMs:+at,stable:!!(stable&&native)};');
  source=checked(source,'op,unread:unread()','op,online:navigator.onLine,unread:unread()');
  source=checked(source,' const registration=await send',read(__dirname,'unread.js')+
    '\n  const inspect=watchRows({wa,channel,send,encode});\n  const registration=await send');
  source=checked(source,'},async sync(){','},async sync(){\n   await inspect();if(ended)return;');
  // No navigation trial, draft editing, outbound actions or original reader credentials.
  const start=source.indexOf('   const editor='),end=source.indexOf("    if(!valid())return 'Waiting for chat';",start);
  if(start<0||end<=start)throw Error('Reader source mismatch');
  source=source.slice(0,start)+"   async function process(){\n    let j=await call('focus');\n"+
    "    if(!j||j.stop)return stop('Reconnect the station');\n    if(j.retry)return 'Waiting for worker';\n"+source.slice(end);
  source=source.replaceAll('test chat','direct chat').replaceAll('Test chat','Chat').replace('direct fictional direct','authorized direct').replace('Retrying queued test message','Retrying queued message').replace('Wrong test slot','Wrong slot')
    .replace("+' · '+(j.parts||0)+' parts'","").replaceAll('yoasSix','yoasDm4');
  write('reader/reader.js',source);
  write('reader/pair.html','<!doctype html><meta charset="utf-8"><title>Dan Mart 4</title><body style="width:280px;font:15px system-ui"><h3>Dan Mart 4</h3><label><input type="checkbox" id="approve">I verified the dedicated account. Monitor its open direct chats.</label><p><input type="password" id="code" placeholder="Station pairing code"></p><button id="bind">Start</button> <button id="stop">Stop</button><pre id="status"></pre><script src="pair.js"></script></body>');
  write('reader/pair.js',read(__dirname,'pair.js'));
  const overlay=require('./adapter.cjs').overlay(bank,true);
  for(const [name,data] of Object.entries(overlay))write('collector/'+name,data);
  const copy=name=>write('collector/'+name,fs.readFileSync(path.join(bank,name)));
  for(const name of ['parser.js','store.js','bank.js','dashboard.html','dashboard.js','popup.js','ui.css',
    'offscreen.html','offscreen.js','monitor.js','match.js'])copy(name);
  for(const name of ['Core-LICENSE.txt','eng.traineddata.gz','LICENSE','NOTICE.txt','pdf.min.mjs',
    'pdf.worker.min.mjs','tesseract-core-lstm.wasm.js','Tesseract-LICENSE.md','tesseract.min.js',
    'tesseract.min.js.LICENSE.txt','worker.min.js','worker.min.js.LICENSE.txt'])copy('vendor/'+name);
  for(const name of ['device.cjs','image.cjs','normalize.ps1','inbox.cjs','parse.cjs','store.cjs','sync.cjs'])
    write('yoas-desktop/app/'+name,read(path.join(root,'tools/yoas-desktop/app'),name));
  write('dan-mart/relay.cjs',read(__dirname,'relay.cjs'));
  write('dan-mart/check.cjs',read(__dirname,'check.cjs'));
  const node=fs.readFileSync(process.execPath);
  const license=fs.readFileSync(path.join(root,'test-artifacts/node-LICENSE.txt'));
  const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
  if(digest(node)!=='ba93f9a70bd86fce3ebbb39ec758501458453467aa92a34a0a3602d1e3fc2b9c'||
     digest(license)!=='5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace')
    throw Error('Review and pin the signed Windows Node.js runtime and matching license');
  write('runtime/node.exe',node);write('runtime/LICENSE.txt',license);
  write('dan-mart/startup.cjs',read(__dirname,'startup.cjs'));
  write('dan-mart/staff.cjs',read(__dirname,'staff.cjs'));
  write('INSTALL.md',read(__dirname,'INSTALL.md'));
  const run='@echo off\r\ncd /d "%~dp0"\r\n"runtime\\node.exe" dan-mart\\check.cjs\r\nif errorlevel 1 (pause & exit /b 1)\r\n';
  write('Check.cmd',run+'"runtime\\node.exe" dan-mart\\startup.cjs Check\r\npause\r\n');
  for(const name of ['Enable','Disable'])
    write(name+'-startup.cmd',run+'"runtime\\node.exe" dan-mart\\startup.cjs '+name+'\r\npause\r\n');
  for(let i=1;i<=4;i++)write('stations/pc'+i+'.txt','PC '+i+' of 4. Enroll here. Copy only the matching authorized pc'+i+'.json to the local station.json location. No private key is shared.\r\n');
  for(const [name,option] of [['Enroll','--enroll'],['Start','--run'],['Telegram-enroll','--telegram-enroll']])
    write(name+'.cmd',run+'"runtime\\node.exe" dan-mart\\relay.cjs '+option+'\r\npause\r\n');
  const entries=fs.readdirSync(folder,{recursive:true}).filter(n=>fs.statSync(path.join(folder,n)).isFile());
  write('SHA256SUMS.txt',entries.sort().map(n=>crypto.createHash('sha256').update(fs.readFileSync(path.join(folder,n))).digest('hex')+
    '  '+n.replaceAll('\\','/')).join('\n'));
  console.log('Staged',entries.length,'files. No account or station enabled.');
}
if(require.main===module)build();
