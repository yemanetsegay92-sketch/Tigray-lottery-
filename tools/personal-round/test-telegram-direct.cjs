'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os');
const {chromium}=require('playwright');
const kit=path.resolve(process.argv[2]||'test-artifacts/personal-kit');
const {system,card}=require(path.join(kit,'engine.cjs'));
const src=fs.readFileSync(path.join(kit,'reader/telegram.js'),'utf8');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'y4-tg-'));
async function main(){
 const s=system(tmp,'practice'),browser=await chromium.launch({headless:true});
 try{
   await s.seed();
   const page=await browser.newPage();
   page.setDefaultTimeout(9000);
   await page.route('**/*',r=>r.request().url().split('#')[0]==='https://web.telegram.org/k/?account=2'?
     r.fulfill({contentType:'text/html',body:'<div class="chatlist"><a class="active" data-peer-id="12345" href="#12345">Example</a></div>'+
      '<div class="chat active"><div class="topbar"><div class="chat-info">'+
      '<span class="peer-title" data-peer-id="12345">Example</span><div class="person-avatar" data-peer-id="12345">X</div></div>'+
      '<div class="pinned-container"><span class="peer-title" data-peer-id="23456">Other</span></div></div>'+
      '<div class="bubbles"><div class="bubble is-in" data-peer-id="12345" data-mid="1">Previous</div></div></div>'}):r.abort());
   await page.goto('https://web.telegram.org/k/?account=2#@DemoGuest');
   await page.evaluate(photo=>{
     window.accepted=[];window.halted=false;window.binds=0;
     Object.defineProperty(window,'chrome',{value:{runtime:{id:'fixture',sendMessage:async m=>{
       if(m.op==='event')accepted.push(m);
       if(m.op==='stop')window.halted=true;
       if(m.op==='bind')window.binds++;
       return m.op==='bind'?{paired:true}:m.op==='draft'?{draft:'Ticket fixture'}:{state:'queued'};
     }}}});
     window.add=(id,text,kind='is-in')=>{
       const b=document.createElement('div');
       b.className='bubble '+kind;
       Object.assign(b.dataset,{peerId:'12345',mid:String(id),timestamp:Math.floor(Date.now()/1000)});
       b.innerHTML='<div class="message">'+text+'<span class="time">11:33</span></div>'+
         (text?'':'<div class="attachment"><img class="media-photo" src="'+photo+'"></div>');
       document.querySelector('.bubbles').append(b);
     };
   },'data:image/png;base64,'+card('telegram').toString('base64'));
   await page.addScriptTag({content:src});
   await page.evaluate(async()=>{
     const attempt=()=>yoasPersonal.bind('telegram','','test-only');
     const link=document.querySelector('.chatlist a');
     for(const selector of ['.bubble','.chatlist a','.chat-info .peer-title','.person-avatar']){
       const el=document.querySelector(selector);
       el.dataset.peerId='23456';await attempt();el.dataset.peerId='12345';
     }
     link.setAttribute('href','#23456');await attempt();link.setAttribute('href','#12345');
     link.classList.remove('active');await attempt();link.classList.add('active');
     link.after(link.cloneNode(true));await attempt();link.nextElementSibling.remove();
     const avatar=document.querySelector('.person-avatar');
     avatar.hidden=true;await attempt();avatar.hidden=false;
     location.hash='#-12345';await attempt();location.hash='#@DemoGuest';
     for(const el of document.querySelectorAll('[data-peer-id="12345"]'))el.dataset.peerId='-12345';
     link.setAttribute('href','#-12345');await attempt();
     for(const el of document.querySelectorAll('[data-peer-id="-12345"]'))el.dataset.peerId='12345';
     link.setAttribute('href','#12345');
   });
   assert.equal(await page.evaluate(()=>binds),0);
   assert.equal(await page.evaluate(()=>yoasPersonal.bind('telegram','','test-only')),'Starting');
   await page.evaluate(()=>{
     add(2,'Wrong Name','is-out');add(3,'Wrong Name','is-service is-in');
     add(4,'<i class="forwarded">Wrong Name</i>');add(5,'<i class="reply">Wrong Name</i>');
     add(6,'Name: Demo Hana');add(6,'Name: Demo Hana');add(7,'');add(8,'0700000004');
   });
   await page.waitForFunction(()=>accepted.length>=3);
   const list=await page.evaluate(()=>accepted);assert.equal(list.length,3);
   assert.equal(new Set(list.map(m=>m.route)).size,1);
   assert.equal(new Set(list.map(m=>m.part.id)).size,3);
   assert(!JSON.stringify(list).includes('@DemoGuest'));
   assert.equal(list[1].part.bytes,card('telegram').toString('base64'));
   for(const {route,part:p} of list)s.enqueue('telegram',{op:'message',route,message:p.id,
     text:p.text,bytes:p.bytes||'',sentMs:p.sentMs,stable:p.stable});
   await s.drain();
   const [row]=s.orders();assert.equal(row.state,'approved');assert.equal(row.method,'sms');
   assert.equal(row.name,'Demo Hana');assert.equal(row.phone,'******0004');
   assert(row.draft.includes('TEST-'+row.ticket));assert.equal(s.counts().tickets,1);
   assert.equal(await page.evaluate(()=>yoasPersonal.draft()),'Ticket fixture');
   await page.evaluate(()=>{document.querySelector('.chat-info .peer-title').dataset.peerId='34567';});
   assert.doesNotMatch(await page.evaluate(()=>yoasPersonal.draft()),/Ticket fixture/);
   await page.waitForFunction(()=>halted);
   await page.evaluate(()=>{document.querySelector('.chat-info .peer-title').dataset.peerId='12345';location.hash='#12345';halted=false;});
   assert.equal(await page.evaluate(()=>yoasPersonal.bind('telegram','','test-only')),'Starting');
   await page.evaluate(()=>{history.replaceState(null,'','?account=1#12345');add(10,'No Capture');});
   assert.doesNotMatch(await page.evaluate(()=>yoasPersonal.draft()),/Ticket fixture/);
   await page.waitForFunction(()=>halted);assert.equal(await page.evaluate(()=>accepted.length),3);
   console.log('PASS Telegram K direct username + numeric, 10 invalid identities blocked, duplicate, outgoing, forward, reply, history, image OCR, synthetic SMS, ticket, draft and tab/account changes.');
 }finally{await browser.close();s.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
 if(path.dirname(tmp)===path.resolve(os.tmpdir())&&path.basename(tmp).startsWith('y4-tg-'))fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
});
