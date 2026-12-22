'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
module.exports=({root,dest,mod,put,read})=>{
 const here=n=>read(path.join(__dirname,n));
 const change=(n,...reps)=>mod(n,s=>{
   for(const [a,b] of reps){assert.equal(s.split(a).length,2,n+' source changed at '+a);s=s.replace(a,()=>b);}
   return s;
 });
 require('../personal-round/build.cjs').buildDomain(dest);
 const f=path.join(dest,'collector','parser.js');
 if(hash(fs.readFileSync(f))==='080e6b75423f0a3fad623d10e022fc7f09d71a6cf5a7d1355b077cecf4ccda5b'){
   assert(read(f).endsWith(here('branch.js')));
   assert.equal(hash(fs.readFileSync(path.join(dest,'collector/manifest.json'))),'1b63848be5c4f7037968905bcd590665b47b39127f55d52ed2d6548a0c20297e');
   assert.equal(hash(fs.readFileSync(path.join(dest,'collector/popup.html'))),'bd86a4415affda896a9ac42a459121ca9fe6a16bbcc0e47b81c18770de7644d4');
 }else{
 assert.equal(hash(fs.readFileSync(f)),'ee0081099d34502371532bbea7411d9809596bed3c17128e7dd49297f9ff1328');
 put('collector/parser.js',read(f)+'\n'+here('branch.js'));
 for(const n of ['collector/manifest.json','collector/popup.html'])change(n,['0.3.3','0.3.4']);
 }
 put('access.cjs',here('access.cjs'));
 put('previous.js',read(path.join(root,'admin/js/previous.js')));
 change('launch.cjs',['     if(!fs.existsSync(dir))fs.cpSync',here('upgrade.txt')+'\n     if(!fs.existsSync(dir))fs.cpSync'],
 ['   if(!process.env.YOAS_TEST_NO_LINKS)',"   require('./access.cjs').provision(home());\n   if(!process.env.YOAS_TEST_NO_LINKS)"]);
 change('db.cjs',["    list(c){return", "    count:c=>sql.prepare('SELECT COUNT(*) n FROM docs WHERE c=?').get(c).n,\n"+
  "    page(c,after,limit){return sql.prepare('SELECT rowid as cursor,id,data FROM docs WHERE c=? AND rowid>? ORDER BY rowid LIMIT ?').all(c,after,limit)\n"+
  "      .map(r=>({...unpack(c,r.id,r.data),cursor:r.cursor}));},\n    list(c){return"]);
 change('engine.cjs',["db.list('paymentClaims').length","db.count('paymentClaims')"],["db.list('tickets').length","db.count('tickets')"],
  ["notes:[r.alert,...r.flags","notes:[r.debit?'Sender debit · verify CBE reference separately':'',r.alert,...r.flags"]);
 change('server.cjs',["const assets={","const assets={'/previous.js':'previous.js',"],
  ["  const auth=loginKey(root)","  const access=require('./access.cjs').scope(root);\n  const auth=loginKey(root)"],
  ["    if(op==='state')return state();","    if(op==='state')return {...state(),administrator:!!access.actor(token)};"],
  ["    if(op==='switch')await use(m.target);",here('local-control.txt')+"\n    if(op==='switch'){access.lock(token);await use(m.target);}"]);
 change('index.html',['000001–100000','Random unique numbers · expandable'],
  ['<script src="/desk.js">','<script src="/previous.js"></script><script src="/desk.js">'],
  ['<footer>', '<details id="localAdmin"><summary>Local test administrator</summary>'+
    '<form id="adminAccess" autocomplete="off"><label>Private code from Install <input id="accessCode" type="password" autocomplete="off" required maxlength="24"></label><button>Unlock</button></form>'+
    '<button type="button" id="adminLock" hidden>Lock administrator</button></details>'+
    '<section id="previous" hidden></section><footer>']);
 change('desk.js',["function draw(x){",here('local-ui.txt')+"\nfunction draw(x){\n"+
    " if(mode!==x.mode)historyPanel.reset();\n if('administrator' in x||mode!==x.mode){historyPanel.visible(!!x.administrator);$('adminLock').hidden=!x.administrator;$('adminAccess').hidden=!!x.administrator;}\n $('localAdmin').hidden=!x.ready;"],
    ["catch{ $('online').textContent='Worker unavailable","catch{ historyPanel.reset();$('online').textContent='Worker unavailable"]);
 mod('desk.css',s=>s+'\n[hidden]{display:none!important} #previous table{width:100%;text-align:left}#previous td,#previous th{padding:6px;border-bottom:1px solid #ccd9d7}#previous input{max-width:100%}\n');
 // Station preparation uses the existing RC2 offline enrollment code. No
 // delivery command, production configuration, client data or private keys.
 const rc2=path.join(root,'test-artifacts/dan-mart-rc2');
 const m=fs.readFileSync(path.join(rc2,'SHA256SUMS.txt'));
 assert.equal(hash(m),'abfa1ada85328f8fb4909843ee0d511ac81b06ef9b6b1e4645abcb90e7d326bf');
 for(const line of m.toString().trim().split(/\r?\n/)){
   const [sum,n]=line.split('  ');if(!/^(dan-mart\/relay\.cjs|yoas-desktop\/app\/.*|reader\/.*|stations\/.*)$/.test(n))continue;
   const b=fs.readFileSync(path.join(rc2,n));assert.equal(hash(b),sum);
   if(!n.startsWith('stations/'))put('client/'+n,b);
 }
 change('client/dan-mart/relay.cjs',["['--enroll','--run','--telegram-enroll']","['--enroll','--telegram-enroll']"]);
 for(const [name,flag] of [['Enroll','--enroll'],['Telegram-enroll','--telegram-enroll']]){
   put('client/'+name+'.cmd','@echo off\r\ncd /d "%LOCALAPPDATA%\\YOAS-Round4-Station\\program" || exit /b 1\r\n"runtime\\node.exe" --no-warnings launch.cjs check || exit /b 1\r\n"runtime\\node.exe" --no-warnings client\\dan-mart\\relay.cjs '+flag+'\r\npause\r\n');
 }
 ['Administrator and CBE Collector','Telegram operator','WhatsApp operator','imo operator','Optional technical support only'].forEach((role,i)=>put('client/stations/pc'+(i+1)+'.txt',role+'\r\n'+(i===4?'No enrollment, relay, customer records or credentials. Use temporary diagnostics only.':'Enroll a unique key under the assigned Windows user. Read client instructions first.')));
 put('client/READ FIRST.txt',here('client.txt'));
 put('previously-sold.csv','\uFEFFname,phone,ticket,reference,saleDate\r\n');
 mod('READ ME FIRST.txt',s=>here('admin.txt')+'\n'+s);
};
