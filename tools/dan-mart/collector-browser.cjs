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
async function exercise(extension,reference,account,amount=2500,holder='DAN MART'){
 const tail=account.slice(-4);
 const online=JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'))).version==='0.3.7';
 if(!online)assert.equal(JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'))).version,'0.3.6');
 const route='/web/conversations/DM4-SYNTHETIC',url='https://messages.google.com'+route;
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-browser-'));
 const launch=()=>chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
   args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--disable-background-networking',
     '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server','--no-first-run']});
 let ctx=await launch(),srv;
 try{
  await ctx.route(/^https?:/,r=>r.request().url().startsWith('http://127.0.0.1:49749/')?r.continue():r.abort());
  const w=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000});
  const base=w.url().split('/ledger.js')[0],extensionId=new URL(w.url()).hostname;
  const events=[],code=online?'T'+'A'.repeat(32):crypto.randomBytes(8).toString('hex');
  const intercept=()=>{
    globalThis.fetch=async(url,opts)=>{
     if(url!=='https://www.tigraylottery.com/api/admin/approvals')throw Error('External network disabled');
     const {action,lotteryId,collector,payload:p}=JSON.parse(opts.body);
     if(action!=='danmart-online'||lotteryId!=='danmart-test'||!collector)throw Error('Wrong destination');
     if(p.op==='bind'&&p.code==='A'.repeat(32))return Response.json({token:'b'.repeat(64)});
     if(p.token!=='b'.repeat(64))throw Error('Unauthenticated');
     await chrome.storage.local.set({['fixture_'+crypto.randomUUID()]:p.event||{op:p.op,tail:p.tail,accountHash:p.accountHash}});
     return Response.json({ok:true});
    };
  };
  if(online){
   await w.evaluate(intercept);
   await w.evaluate(()=>chrome.storage.onChanged.addListener(changes=>{
    for(const [k,v] of Object.entries(changes))if(k.startsWith('fixture_'))console.log('fixture:'+JSON.stringify(v.newValue));
   }));
   ctx.on('console',msg=>{if(msg.text().startsWith('fixture:'))events.push(JSON.parse(msg.text().slice(8)))});
  }else{
  srv=server(receiver({extensions:{collector:extensionId},routes:{collector:'fixture'}},{
    enqueue(ch,p){assert.equal(ch,'collector');events.push(p);}
  },{collector:code}));
  await new Promise((ok,no)=>srv.on('error',no).listen(49749,'127.0.0.1',ok));}
  const page=await ctx.newPage();page.setDefaultTimeout(6000);
  await page.goto(base+'/popup.html');if(online)await page.evaluate(intercept);
  const chat=await ctx.newPage();
  const sms=s=>'Dear Customer your Account 1********'+tail+' has been credited with ETB '+amount+'. Your Current Balance is ETB 9999. Thank you for Banking with CBE!. '+s;
  await chat.route(url,r=>r.fulfill({contentType:'text/html',body:'<main><mw-conversation-header><mws-header><h2>CBE</h2></mws-header></mw-conversation-header><mws-text-message-part>'+sms('FT9999999999')+'</mws-text-message-part></main>'}));
  await chat.goto(url);await chat.bringToFront();
  const tab=await w.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,url);
  const start=await page.evaluate(({tab,route,tail})=>chrome.runtime.sendMessage({kind:'begin',tab,route,tail}),{tab,route,tail});
  assert.equal(start.ok,true);
  const records=()=>w.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).map(r=>[r.ft,r.state]));
  await until(async()=>(await records()).length===1,'Observer did not start');
  await page.locator('summary').click();await page.fill('#dmAccount',account);await page.fill('#dmCode',code);await page.click('#dmPair');
  await until(()=>events.length,'Station did not pair');
  assert(events.some(e=>e.accountHash===crypto.createHash('sha256').update('dm4-cbe|'+account).digest('hex')&&e.tail===account.slice(-4)));
  const add=t=>chat.evaluate(t=>{const el=document.createElement('mws-text-message-part');el.textContent=t;document.querySelector('main').append(el);},t);
  await add(sms(reference));
  await until(()=>events.some(e=>e.reference===reference),'Missing ledger delivery');
  assert.equal(events.filter(e=>e.op==='credit').length,1);
  // Feed a fictional structured official result into the existing bank parser.
  await w.evaluate(async({reference,account,amount,holder,tail})=>{
    const book=await chrome.storage.local.get(null);
    const [k,r]=Book.entries(book).find(([,row])=>row.ft===reference);
    const job={tail,ft:reference,cents:Math.round(amount*100)};
    const parsed=Receipt.parse({ft:reference,status:'completed',receiverName:holder,creditAccount:account,
     currency:'ETB',amountCredited:amount.toFixed(2),transactionDateTime:new Date(Date.now()-12000).toISOString()},job);
    await chrome.storage.local.set(Book.settle({...book,[k]:{...r,job}},k,parsed));
  },{reference,account,amount,holder,tail});
  await until(()=>events.some(e=>e.state==='completed'),'Missing bank enrichment');
  await add(sms(reference));await add(sms('FT2222222222').replace(tail,'9999'));
  await add(sms('https://mbreciept.cbe.com.et/v2-DemoOnlyMixEdTest001'));
  await until(()=>events.some(e=>e.problem==='v2_pending'),'V2 failure did not reach pending review');
  await add(sms('').replace('9999','12499'));
  await until(()=>events.some(e=>e.internalReference&&!e.reference&&e.sourceKind==='sms'),'No-link credit missing');
  const pending=events.filter(e=>e.internalReference&&!e.reference);
  assert.equal(new Set(pending.map(e=>e.internalReference)).size,2);
  assert(pending.some(e=>e.pendingReason==='v2_pending'));
  assert(pending.every(e=>!e.reference&&e.smsHash.length===64));
  assert(await w.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).filter(r=>!r.ft).every(r=>r.originalSms.includes('Balance')&&!Book.safeRecord(r).originalSms)));
  const entries=await records();
  assert.equal(entries.filter(r=>r[0]===reference).length,1);
  assert.ok(entries.some(r=>r[1]==='retry'||r[1]==='review'));
  assert.equal(events.filter(e=>e.op==='credit'&&!e.internalReference).length,online?0:2);
  assert.ok(events.every(e=>!JSON.stringify(e).includes('Balance')&&!JSON.stringify(e).includes('https:')));
  assert.ok(events.filter(e=>e.op==='credit').every(e=>e.reference===reference||e.internalReference));
  await page.click('#dmStop');
  await until(async()=>w.evaluate(async online=>!(await chrome.storage[online?'local':'session'].get('dmSession')).dmSession,online),'Disconnect failed');
  assert.ok(await w.evaluate(async()=>(await chrome.storage.local.get('armed')).armed));
  const original=await w.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).filter(r=>!r.ft).map(r=>[r.id,r.originalSms]).sort());
  await ctx.close();ctx=await launch();
  await ctx.route(/^https?:/,r=>r.abort());
  const again=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000});
  const restored=await again.evaluate(async()=>Book.records(await chrome.storage.local.get(null)).filter(r=>!r.ft).map(r=>[r.id,r.originalSms]).sort());
  assert.deepEqual(restored,original);
  const ledger=await ctx.newPage();await ledger.goto(base+'/dashboard.html');
  await ledger.fill('#ref',original[0][0].toUpperCase());await ledger.waitForSelector('#rows details',{timeout:6000});
  assert.equal(await ledger.locator('#rows tr').count(),1);
  assert.equal(await ledger.locator('#rows details p').textContent(),original[0][1]);
  console.log('PASS restarted collector retained original SMS, searchable permanent ID and exact one-row lookup');
  return events;
 }finally{
  await ctx.close();if(srv?.listening)srv.close();
  if(path.dirname(profile)===path.resolve(os.tmpdir())&&path.basename(profile).startsWith('dm4-browser-'))
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});
 }
}
module.exports={exercise};
if(require.main===module)exercise(path.resolve(process.argv[2]),'FT1234567890','1000000016732',1375,'SAMPLE STORE')
 .then(events=>console.log('Isolated Chromium extension passed',events.map(e=>e.problem||e.state||e.op)))
 .catch(e=>{console.error(e);process.exitCode=1;});
