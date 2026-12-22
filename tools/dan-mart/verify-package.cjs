'use strict';
process.env.DM4_CBE_ACCOUNT='1000000018013'; // synthetic, never inherit an installed receiver
// Disposable Chromium contexts only. Fulfill *all* origins locally. Never use
// an employee browser profile or an authenticated messaging session.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {test,after,before}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {sha,ACCOUNT}=require('../../lib/dan-mart/policy.cjs');
const base=path.resolve(process.argv[2]||'test-artifacts/dan-mart');
const read=p=>fs.readFileSync(path.join(base,p),'utf8');
let browser;
before(async()=>{browser=await chromium.launch({headless:true});});
after(async()=>{await browser?.close();});
test('distribution checksums, no source navigation trial, no code for sending, retries unchanged',()=>{
 for(const row of read('SHA256SUMS.txt').split('\n')){
   const [sum,file]=row.split('  ');assert.equal(sha(fs.readFileSync(path.join(base,file))),sum);
 }
 assert.ok(!fs.existsSync(path.join(base,'reader/nav.js')));
 assert.doesNotMatch(read('reader/reader.js'),/execCommand|\.click\(|insertText/);
 assert.match(read('collector/store.js'),/attempts<7/);
 for(const p of ['reader','collector']){
  const manifest=JSON.parse(read(p+'/manifest.json'));assert.equal(manifest.key,undefined);
  if(p==='reader')assert.ok(manifest.host_permissions.includes('http://127.0.0.1/*'));
  else assert.match(manifest.content_security_policy.extension_pages,/http:\/\/127\.0\.0\.1:49749/);
 }
});
test('collector parser limits primary eligibility to exact bank details and timezone-qualified evidence',()=>{
 const ctx=vm.createContext({URL});
 for(const name of ['parser','receipt','store'])vm.runInContext(read('collector/'+name+'.js'),ctx);
 const value={creditAccount:ACCOUNT.number,receiverName:ACCOUNT.holderName,amountCredited:'2500.00',
  status:'completed',currency:'ETB',ft:'FT1234567890',transactionDateTime:'2026-12-22T09:00:00+03:00'};
 const parse=v=>ctx.Receipt.parse({...value,...v},{tail:'8013',ft:value.ft,cents:250000});
 const a=parse({});assert.equal(a.details.dm.complete,true);
 assert.equal(a.details.dm.receiver,ACCOUNT.number);assert.equal(a.details.dm.holder,'DAN MART');
 assert.equal(parse({creditAccount:'***8013'}).details.dm.complete,false);
 assert.equal(parse({transactionDateTime:'22/12/2026 09:00'}).details.dm.complete,false);
 assert.equal(parse({creditAccount:'1234567899999'}).details,undefined);
 assert.equal(parse({amountCredited:'2500.01'}).details,undefined);
 assert.equal(parse({status:'reversed'}).details,undefined);
 assert.equal(parse({beneficiaryName:'OTHER'}).details.dm.conflict,true);
});
for(const wa of [true,false])test((wa?'WhatsApp':'imo')+' reader handles separate image and text on isolated fixtures and skips outgoing bubbles',async()=>{
 const page=await browser.newPage({serviceWorkers:'block'});
 const host=wa?'https://web.whatsapp.com/':'https://web.imo.im/';
 const html='<style>.msg-content,.selectable-text{display:block;width:200px}img{width:320px}</style>'+
  (wa?'<div id="main"><footer><div role="textbox" aria-label="Type a message to Fictional"></div></footer><div data-id="false_100@lid_seed"></div></div>':
   '<div class="chat-normal" data-chat-type="direct" data-chat-id="synthetic"><div class="header__name-text">Fictional</div></div>');
 await page.route('**/*',r=>r.request().url()===host?r.fulfill({body:html,contentType:'text/html'}):r.abort());
 await page.goto(host);
 await page.evaluate(()=>{
  window.captured=[];window.unreads=[];
  Object.defineProperty(window,'chrome',{value:{runtime:{id:'fixture',sendMessage:async m=>{
    if(m.op==='event')captured.push(m);
    if(m.op==='unread')unreads.push(m);
    return m.op==='bind'?{paired:true}:{state:'queued'};
  }}}});
 });
 await page.addScriptTag({content:read('reader/reader.js')});
 await page.evaluate(async wa=>{
   await yoasDm4.bind(wa?'whatsapp':'imo',wa?'W-TEST':'I-TEST','abcd1234abcd1234');
   const sidebar=document.createElement('div');sidebar.id='pane-side';
   sidebar.innerHTML=[100,101,102].map(id=>wa?
     '<div role="row" data-chat-id="'+id+'@lid">Same Name <span aria-label="2 unread messages">2</span></div>':
     '<div class="session-list__item" data-chat-type="direct" data-chat-id="'+id+'">Same Name <b class="unread-count">3</b></div>').join('');
   document.body.append(sidebar);
   const root=document.querySelector(wa?'#main':'.chat-normal');
   const canvas=document.createElement('canvas');canvas.width=350;canvas.height=200;
   const ct=canvas.getContext('2d');ct.fillText('FICTIONAL TEST ONLY',30,90);
   const clock=new Date().toTimeString().slice(0,5);
   for(const [i,label] of ['','Demo Guest','0700000000','outgoing'].entries()){
     const row=document.createElement('div');
     row.className=(wa?'':'chat-message__item')+(i===3?' message-out':'');
     row.setAttribute(wa?'data-id':'data-message-id',wa?'false_100@lid_'+i:'msg'+i);
     if(wa)row.setAttribute('role','row');
     const text='<span class="'+(wa?'selectable-text':'msg-im__body-content')+'">'+label+'</span>';
     const image='<img aria-label="Open picture" alt="media cover" src="'+canvas.toDataURL()+'">';
     row.innerHTML='<div class="msg-content">'+(label?text:image)+'</div><span>'+clock+'</span>';
     root.append(row);
   }
 },wa);
 await page.waitForFunction(()=>captured.length>=3,null,{timeout:8000});
 const events=await page.evaluate(()=>captured);
 assert.equal(events.length,3);assert.equal(new Set(events.map(e=>e.route)).size,1);
 assert.equal(new Set(events.map(e=>e.part.id)).size,3);assert.ok(events.every(e=>e.part.stable));
 assert.ok(events[0].part.bytes.length>100);assert.equal(events[1].part.text,'Demo Guest');
 const indicators=await page.evaluate(()=>unreads);
 assert.equal(indicators.length,3);assert.equal(new Set(indicators.map(x=>x.route)).size,3);
 assert.ok(indicators.every(x=>x.count===(wa?2:3)));
 assert.ok(!JSON.stringify(indicators).includes('Same Name'));
 await page.evaluate(wa=>{
   const sidebar=document.querySelector('#pane-side');sidebar.prepend(sidebar.lastElementChild);
   const root=document.querySelector(wa?'#main':'.chat-normal');
   const other=root.cloneNode(true);other.querySelectorAll(wa?'[role="row"]':'.chat-message__item').forEach(el=>el.remove());
   if(wa)other.querySelector('[data-id]').setAttribute('data-id','false_101@lid_new');
   else other.dataset.chatId='101';
   const row=root.querySelector(wa?'[role="row"]':'.chat-message__item').cloneNode(true);
   row.setAttribute(wa?'data-id':'data-message-id',wa?'false_101@lid_0':'msg0');
   other.append(row);root.replaceWith(other);
 },wa);
 await page.waitForFunction(()=>captured.length===4,null,{timeout:9500});
 const changed=await page.evaluate(()=>({first:captured[0].route,second:captured[3].route,alerts:unreads.length}));
 assert.notEqual(changed.first,changed.second);assert.equal(changed.alerts,3);
 await page.close();
});
test('staff dashboard displays gaps and an incomplete order, employee has no admin controls',async()=>{
 const page=await browser.newPage({serviceWorkers:'block'});
 const root=path.resolve(__dirname,'../..'),requests=[];
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url());
   const respond=body=>r.fulfill({body,contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
   if(url.pathname==='/admin/dan-mart')return r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'admin/dan-mart.html'),'utf8')});
   if(['/admin/js/dan-mart.js','/admin/js/previous.js','/admin/js/dm4-login.mjs'].includes(url.pathname))return respond(fs.readFileSync(path.join(root,url.pathname),'utf8'));
   if(url.pathname==='/admin/admin.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync(path.join(root,url.pathname),'utf8')});
   if(url.pathname==='/firebase.js')return respond('');
   if(url.pathname.endsWith('firebase-firestore.js'))return respond("export const getFirestore=()=>({}),doc=()=>({}),onSnapshot=()=>()=>{};");
   if(url.pathname.endsWith('firebase-app.js'))return respond("export const getApp=()=>({options:{}}), initializeApp=()=>({});");
   if(url.pathname.endsWith('firebase-auth.js'))return respond("const currentUser={emailVerified:true,getIdToken:async()=>'fake'}; export const getAuth=()=>({currentUser}),onAuthStateChanged=(a,f)=>f(currentUser),setPersistence=async()=>{},signInWithEmailAndPassword=0,signOut=0,sendEmailVerification=0,browserSessionPersistence=0;");
   if(url.pathname==='/api/admin/approvals'){
     if(url.searchParams.get('dm4Auth'))return r.fulfill({json:{ok:true,tenantId:'fake'}});
     requests.push(r.request().postDataJSON());
     return r.fulfill({json:{ok:true,enabled:false,role:'employee',scope:'telegram',sources:[],totals:{incomplete:1},
       gaps:[{channel:'imo',problem:'gap',at:Date.now()}],rows:[{at:Date.now(),channel:'telegram',route:'abc',names:['Demo Guest'],
        phones:[],flags:[],missing:['phone'],state:'incomplete',amount:null}]}});
   }
   return r.abort();
 });
 await page.goto('https://fixture.invalid/admin/dan-mart');
 await page.locator('#rows tr').waitFor({timeout:5000});
 assert.match(await page.locator('#rows').innerText(),/missing phone/);
 assert.equal(await page.locator('#management').isVisible(),false);
 assert.match(await page.locator('#gaps').innerText(),/imo/);
 assert.deepEqual(await page.locator('#rows button').allTextContents(),['Complete','Correct details']);
 await page.locator('#rows button').first().click();
 assert.equal(await page.locator('#person').isDisabled(),true);
 assert.equal(await page.locator('#phone').isDisabled(),false);
 assert.equal(await page.locator('#file').isDisabled(),true);
 assert.equal(await page.locator('#submitButton').isDisabled(),true);
 assert.equal(requests[0].lotteryId,'dan-mart-round-4');
 await page.close();
});
