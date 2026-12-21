'use strict';
// Run only in a new temporary browser. All non-loopback network is blocked.
// This exercises the actual extension service worker, permission boundary,
// Messages mutation observer, pairing, station server, retry queue and replay.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {receiver,server}=require('./relay.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,why){
 const deadline=Date.now()+15000;
 do{if(await fn())return;await pause(130);}while(Date.now()<deadline);
 throw Error(why);
}
async function exercise(extension,reference,account){
 assert.equal(JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'))).version,'0.3.2');
 const route='/web/conversations/DM4-SYNTHETIC',url='https://messages.google.com'+route;
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-browser-'));
 const ctx=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
   args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--disable-background-networking',
     '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server','--no-first-run']});
 let srv;
 try{
  await ctx.route(/^https?:/,r=>r.request().url().startsWith('http://127.0.0.1:49749/')?r.continue():r.abort());
  const w=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000});
  const base=w.url().split('/ledger.js')[0],extensionId=new URL(w.url()).hostname;
  const events=[],code=crypto.randomBytes(8).toString('hex');
  srv=server(receiver({extensions:{collector:extensionId},routes:{collector:'fixture'}},{
    enqueue(ch,p){assert.equal(ch,'collector');events.push(p);}
  },{collector:code}));
  await new Promise((ok,no)=>srv.on('error',no).listen(49749,'127.0.0.1',ok));
  const page=await ctx.newPage();page.setDefaultTimeout(6000);
  await page.goto(base+'/popup.html');
  const chat=await ctx.newPage();
  const sms=s=>'Dear Customer your Account 1********8013 has been credited with ETB 2500. Your Current Balance is ETB 9999. Thank you for Banking with CBE!. '+s;
  await chat.route(url,r=>r.fulfill({contentType:'text/html',body:'<main><mw-conversation-header><mws-header><h2>CBE</h2></mws-header></mw-conversation-header><mws-text-message-part>'+sms('FT9999999999')+'</mws-text-message-part></main>'}));
  await chat.goto(url);await chat.bringToFront();
  const tab=await w.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,url);
  const start=await page.evaluate(({tab,route})=>chrome.runtime.sendMessage({kind:'begin',tab,route,tail:'8013'}),{tab,route});
  assert.equal(start.ok,true);
  const records=()=>w.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).map(r=>[r.ft,r.state]));
  await until(async()=>(await records()).length===1,'Observer did not start');
  await page.locator('summary').click();await page.fill('#dmCode',code);await page.click('#dmPair');
  await until(()=>events.length,'Station did not pair');
  const add=t=>chat.evaluate(t=>{const el=document.createElement('mws-text-message-part');el.textContent=t;document.querySelector('main').append(el);},t);
  await add(sms(reference));
  await until(()=>events.some(e=>e.reference===reference),'Missing ledger delivery');
  assert.equal(events.filter(e=>e.op==='credit').length,1);
  // Feed a fictional structured official result into the existing bank parser.
  await w.evaluate(async({reference,account})=>{
    const book=await chrome.storage.local.get(null);
    const [k,r]=Book.entries(book).find(([,row])=>row.ft===reference);
    const job={tail:'8013',ft:reference,cents:250000};
    const parsed=Receipt.parse({ft:reference,status:'completed',receiverName:'DAN MART',creditAccount:account,
     currency:'ETB',amountCredited:'2500.00',transactionDateTime:new Date(Date.now()-12000).toISOString()},job);
    await chrome.storage.local.set(Book.settle({...book,[k]:{...r,job}},k,parsed));
  },{reference,account});
  await until(()=>events.some(e=>e.state==='completed'),'Missing bank enrichment');
  await add(sms(reference));await add(sms('FT2222222222').replace('8013','9999'));
  await add(sms('https://mbreciept.cbe.com.et/v2-DemoOnlyMixEdTest001'));
  await until(()=>events.some(e=>e.problem==='v2_pending'),'V2 failure did not reach pending review');
  const entries=await records();
  assert.equal(entries.filter(r=>r[0]===reference).length,1);
  assert.ok(entries.some(r=>r[1]==='retry'||r[1]==='review'));
  assert.equal(events.filter(e=>e.op==='credit').length,2);
  assert.ok(events.every(e=>!JSON.stringify(e).includes('Balance')&&!JSON.stringify(e).includes('https:')));
  assert.ok(events.filter(e=>e.op==='credit').every(e=>e.reference===reference));
  await page.click('#dmStop');
  await until(async()=>w.evaluate(async()=>!(await chrome.storage.session.get('dmSession')).dmSession),'Disconnect failed');
  assert.ok(await w.evaluate(async()=>(await chrome.storage.local.get('armed')).armed));
  return events;
 }finally{
  await ctx.close();if(srv?.listening)srv.close();
  if(path.dirname(profile)===path.resolve(os.tmpdir())&&path.basename(profile).startsWith('dm4-browser-'))
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});
 }
}
module.exports={exercise};
if(require.main===module)exercise(path.resolve(process.argv[2]),'FT1234567890','1000000018013')
 .then(events=>console.log('Isolated Chromium extension passed',events.map(e=>e.problem||e.state||e.op)))
 .catch(e=>{console.error(e);process.exitCode=1;});
