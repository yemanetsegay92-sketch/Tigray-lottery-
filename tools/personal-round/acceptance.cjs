'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const kit=path.resolve(process.argv[2]||'test-artifacts/personal-kit');
const {create,port,base,extension}=require(path.join(kit,'server.cjs'));
const {card,refs}=require(path.join(kit,'engine.cjs'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'y4-accept-'));
const reader=path.join(root,'reader'),collector=path.join(root,'collector');
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function until(fn,msg,timeout=30000){
 const end=Date.now()+timeout;
 do{if(await fn())return;await pause(160);}while(Date.now()<end);
 throw Error(msg);
}
const hosts={whatsapp:'https://web.whatsapp.com/',imo:'https://web.imo.im/',telegram:'https://web.telegram.org/k/#12345'};
const render=ch=>'<style>.msg-content,.selectable-text{display:block;width:200px}img{width:320px}</style>'+({
 whatsapp:'<div id="main"><footer><div role="textbox" aria-label="Type a message to Fictional"></div></footer><div data-id="false_100@lid_seed"></div></div>',
 imo:'<div class="chat-normal" data-chat-type="direct" data-chat-id="synthetic"><div class="header__name-text">Fictional</div></div>',
 telegram:'<div class="bubbles"><div class="bubble is-in" data-peer-id="12345" data-mid="1"></div></div>'
})[ch];
let ctx,app;
async function boot(){
 app=await create(root,{reader,collector});
 await new Promise((ok,no)=>app.server.once('error',no).listen(port,'127.0.0.1',ok));
}
async function stop(){
 if(!app?.server?.listening)return;
 await until(()=>!app.engine().busy(),'worker busy');
 await new Promise(ok=>app.server.close(ok));
}
const report=()=>console.log(app.engine().counts(),app.engine().orders().map(x=>[x.channel,x.state,x.notes]),app.engine().gaps().map(g=>g.problem));
async function main(){
 fs.cpSync(path.join(kit,'reader'),reader,{recursive:true});
 const manifest=JSON.parse(fs.readFileSync(path.join(reader,'manifest.json')));
 // Chromium automation has no extension-toolbar gesture. Grant host scope
 // ONLY in this disposable fixture copy, while network is denied.
 manifest.host_permissions.push('https://web.whatsapp.com/*','https://web.imo.im/*','https://web.telegram.org/*');
 fs.writeFileSync(path.join(reader,'manifest.json'),JSON.stringify(manifest));
 fs.cpSync(fs.existsSync(path.join(kit,'collector'))?path.join(kit,'collector'):path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension'),collector,{recursive:true});
 if(!fs.existsSync(path.join(collector,'personal.js')))require(path.join(kit,'patch.cjs')).patch(collector,path.join(root,'backup'));
 await boot();
 const paths=reader+','+collector;
 ctx=await chromium.launchPersistentContext(path.join(root,'browser'),{channel:'chromium',headless:true,
   viewport:{width:1370,height:920},args:['--disable-extensions-except='+paths,'--load-extension='+paths,'--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server','--no-first-run']});
 ctx.setDefaultTimeout(8000);
 await ctx.route(/^https?:/,r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
 await until(()=>ctx.serviceWorkers().length===2,'worker load');
 const w=ctx.serviceWorkers().find(x=>x.url().endsWith('/worker.js')),bank=ctx.serviceWorkers().find(x=>x!==w);
 assert.equal(new URL(bank.url()).hostname,extension(collector));assert.equal(new URL(w.url()).hostname,extension(reader));
 const desk=await ctx.newPage();
 desk.on('pageerror',e=>console.log('Dashboard error',e.message));
 const open=async()=>{
   await desk.goto('about:blank');await desk.goto(base+'/#'+app.login());await desk.waitForSelector('.channel');
 };
 await open();
 const click=async(ch,btn)=>{const i=['telegram','whatsapp','imo','collector'].indexOf(ch);
   await desk.locator('.channel').nth(i).getByRole('button',{name:btn,exact:true}).click();};
 const order=ch=>app.engine().orders().find(r=>r.channel===ch);
 const code=async ch=>{
   await click(ch,'Start');await until(()=>app.status(ch).code,'start confirmation');
   return app.status(ch).code;
 };
 const tabs={};
 for(const ch of Object.keys(hosts)){
   const page=await ctx.newPage();const url=hosts[ch];tabs[ch]=page;
   await page.route(url.split('#')[0],r=>r.fulfill({contentType:'text/html',body:render(ch)}));
   await page.goto(url);await page.bringToFront();
   const tid=await w.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
   const pairing=await code(ch);
   const stat=await w.evaluate(async({ch,tid,pairing})=>{
     await chrome.scripting.executeScript({target:{tabId:tid},files:[ch==='telegram'?'telegram.js':'reader.js']});
     return (await chrome.scripting.executeScript({target:{tabId:tid},func:(ch,code)=>globalThis.yoasPersonal.bind(ch,ch==='imo'?'I-TEST':'W-TEST',code),args:[ch,pairing]}))[0].result;
   },{ch,tid,pairing});
   console.log(ch,stat.split('\n')[0]);
   await until(()=>app.status(ch).status==='Connected',ch+' pairing failed',9000);
   tabs[ch].tid=tid;
 }
 const add=async(ch,idx,text,photo=false)=>tabs[ch].evaluate(({ch,idx,text,photo})=>{
   const clock=new Date().toTimeString().slice(0,5),row=document.createElement('div');
   const img=photo?'<img class="media-photo" aria-label="Open picture" alt="media cover" src="data:image/png;base64,'+photo+'">':'';
   if(ch==='telegram'){
     row.className='bubble is-in';row.dataset.peerId='12345';row.dataset.mid=idx;row.dataset.timestamp=Math.floor(Date.now()/1000);
     row.innerHTML='<div class="message">'+text+'</div>'+img;document.querySelector('.bubbles').append(row);return;
   }
   const wa=ch==='whatsapp';
   row.className=wa?'':'chat-message__item';
   row.setAttribute(wa?'data-id':'data-message-id',wa?'false_100@lid_'+idx:'m'+idx);
   if(wa)row.setAttribute('role','row');
   row.innerHTML='<div class="msg-content">'+(img||'<span class="'+(wa?'selectable-text':'msg-im__body-content')+'">'+text+'</span>')+'</div><span>'+clock+'</span>';
   document.querySelector(wa?'#main':'.chat-normal').append(row);
 },{ch,idx,text,photo:photo&&card(ch).toString('base64')});
 await ctx.setOffline(true);
 await add('imo',4,'ስመይ ሓጎስ ፈተና ፣ 0700000002');
 await pause(2200);
 await ctx.setOffline(false);
 await add('telegram',4,'Name: Demo Guest');await add('whatsapp',4,'',true);
 await add('telegram',5,'',true);await add('imo',5,'',true);
 await add('whatsapp',5,'Selam Example');await add('whatsapp',6,'+251 70 000 0001');await add('telegram',6,'0700000003');
 await until(()=>app.engine().counts().tickets===3,'automatic test orders');
 assert.equal(order('imo').name,'ሓጎስ ፈተና');assert.equal(order('whatsapp').name,'Selam Example');
 assert.equal(order('telegram').phone,'******0003');assert.equal(new Set(app.engine().orders().map(r=>r.ticket)).size,3);
 console.log('Offline/reconnect + three channels + real OCR + ledger passed');
 const manual=desk.locator('#manual');
 await manual.locator('summary').click();
 await manual.locator('[name=name]').fill('Demo Manual');await manual.locator('[name=phone]').fill('0700000004');
 await manual.locator('[name=image]').setInputFiles(path.join(kit,'cards/manual.png'));
 await desk.click('#submit');
 await until(()=>app.engine().counts().tickets===4,'manual approval');
 assert.equal(order('manual').method,'checket');
 await desk.waitForFunction(()=>document.querySelector('#totals').innerText.includes('4 tickets'));
 await desk.locator('#manual summary').click();await desk.locator('#help summary').click();
 await desk.screenshot({path:path.resolve('test-artifacts/personal-preview.png'),fullPage:true});
 const draft=async ch=>w.evaluate(async tid=>(await chrome.scripting.executeScript({target:{tabId:tid},func:()=>globalThis.yoasPersonal.draft()}))[0].result,tabs[ch].tid);
 for(const ch of Object.keys(tabs)){
   const row=desk.locator('.order').filter({hasText:order(ch).ticket});
   await row.getByText('Select for reader').click();
   await until(async()=>await draft(ch)===order(ch).draft,'draft identity');
 }
 await tabs.telegram.evaluate(()=>{location.hash='#23456';});
 assert(!String(await draft('telegram')).includes('TEST-'));
 console.log('Manual fallback fixture, three assisted draft checks and recipient mismatch block passed');
 await add('imo',7,'Name: Second Guest, 0700000005');await add('imo',8,'',true);
 await until(()=>app.engine().orders().some(x=>x.notes.includes('duplicate_evidence')),'duplicate not caught');
 assert.equal(app.engine().counts().tickets,4);
 await desk.bringToFront();
 for(const ch of Object.keys(tabs))if(app.status(ch).enabled){
    await click(ch,'Stop');await until(()=>!app.status(ch).enabled,'stop '+ch);await pause(200);
 }
 await desk.click('#personal');await desk.waitForSelector('#receiver');
 const account='1000000095555';
 for(const [n,v] of Object.entries({number:account,again:account,holder:'Demo Receiver'}))await desk.locator('#receiver [name='+n+']').fill(v);
 await desk.locator('#receiver input[type=checkbox]').check();await desk.locator('#receiver button').click();
 await until(()=>app.engine().mode==='personal'&&app.engine().ready(),'setup');
 assert.equal(app.engine().counts().tickets,0);
 await bankTest({bank,code,account});
 const before=app.engine().counts();
 console.log('Personal test fixture',before);
 await stop();await boot();await open();await desk.click('#personal');
 await until(()=>app.engine().mode==='personal','personal reopen');
 assert.deepEqual(app.engine().counts(),before);assert.equal(app.status('collector').status,'Stopped');
 assert.equal(app.engine().orders()[0].state,'approved');
 await desk.click('#practice');await until(()=>app.engine().mode==='practice','practice reopen');
 assert.equal(app.engine().counts().tickets,4);
 console.log('Restart, isolation and claim persistence passed.');
 for(const mode of ['practice','personal']){
   const dir=path.join(root,mode);
   for(const f of fs.readdirSync(dir).filter(n=>n.startsWith('orders'))){
     const bytes=fs.readFileSync(path.join(dir,f));
     for(const s of [account,'Demo Guest','0700000002','Demo Receiver',refs.manual])assert(!bytes.includes(s));
   }
 }
 console.log('No cleartext receiver or sample customer fields in SQLite files.');
}

async function bankTest({bank,code,account}){
 const route='/web/conversations/Y4-SIM',url='https://messages.google.com'+route;
 const popup=await ctx.newPage();
 await popup.goto(bank.url().replace('ledger.js','popup.html'));
 const chat=await ctx.newPage(),sms=ref=>'Dear Customer your Account 1********5555 has been credited with ETB 10. Your Current Balance is ETB 9999. Thank you for Banking with CBE!. '+ref;
 await chat.route(url,r=>r.fulfill({contentType:'text/html',body:'<main><mw-conversation-header><mws-header><h2>CBE</h2></mws-header></mw-conversation-header><mws-text-message-part>'+sms('FT9999999999')+'</mws-text-message-part></main>'}));
 await chat.goto(url);await chat.bringToFront();
 const tab=await bank.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,url);
 const start=await popup.evaluate(({tab,route})=>chrome.runtime.sendMessage({kind:'begin',tab,route,tail:'5555'}),{tab,route});
 assert.equal(start.ok,true);
 const records=()=>bank.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).length);
 await until(async()=>(await records())===1,'history not preserved');
 await popup.getByText('Personal Round 4 · local test').click();await popup.fill('#yCode',await code('collector'));await popup.click('#yPair');
 await until(()=>app.status('collector').at,'collector not paired',10000);
 const s=app.engine();
 const ref=refs.whatsapp;
 s.enqueue('whatsapp',{op:'message',route:'a'.repeat(64),message:'second',sentMs:Date.now(),stable:true,
  text:'Demo Guest, 0700000000',bytes:card('whatsapp').toString('base64')});
 await s.drain();
 assert.equal(s.orders()[0].state,'unsubmitted');assert.equal(s.counts().credits,0);
 const add=t=>chat.evaluate(t=>{const el=document.createElement('mws-text-message-part');el.textContent=t;document.querySelector('main').append(el);},t);
 await add(sms(ref));
 await until(()=>s.counts().credits===1,'credit not linked');assert.equal(s.counts().tickets,0);
 await bank.evaluate(async({ref,account})=>{
   const data=await chrome.storage.local.get(null);
   const [k,r]=Book.entries(data).find(([,v])=>v.ft===ref);
   const job={y4:await self.y4Wanted(r),ft:ref,tail:'5555',cents:1000};
   if(!job.y4)throw Error('not opted in');
   const outcome=Receipt.parse({ft:ref,status:'completed',receiverName:'DEMO RECEIVER',creditAccount:account,currency:'ETB',
      amountCredited:'10.00',transactionDateTime:new Date().toISOString()},job);
   const patch=Book.settle({...data,[k]:{...r,job}},k,outcome);
   await self.y4Evidence(data,r,outcome,patch);
   if(JSON.stringify(patch).includes(account))throw Error('receiver leaked into patch');
   await chrome.storage.local.set(patch);
 },{ref,account});
 await until(()=>s.counts().tickets===1,'bank completion missing');
 await add(sms(ref));await add(sms('https://mbreciept.cbe.com.et/v2-DemoOnlyMixEdTest001'));
 await until(()=>s.gaps().some(g=>g.problem==='v2_pending'),'v2 hold');
 assert.equal(s.counts().tickets,1);assert.equal(s.counts().credits,1);
 await popup.click('#yOff');await until(()=>app.status('collector').status==='Stopped','bank stop');
 assert(await bank.evaluate(async()=>{const d=await chrome.storage.local.get(null);return d.armed&&d.account==='5555'&&Book.records(d).some(r=>r.job);}));
 console.log('Collector observer, bank fixture enrichment, duplicate protection, V2 review and armed retry preservation passed.');
}
main().catch(e=>{console.error(e.message,e.stack?.split('\n').filter(l=>l.includes('acceptance.cjs')));if(app?.server.listening)report();process.exitCode=1;})
.finally(async()=>{if(ctx)await ctx.close();await stop();
 if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('y4-accept-'))
   fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
});
