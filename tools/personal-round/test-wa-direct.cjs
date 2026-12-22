'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const kit=path.resolve(process.argv[2]||'test-artifacts/personal-kit'),src=fs.readFileSync(path.join(kit,'reader/reader.js'),'utf8');
const {system,card}=require(path.join(kit,'engine.cjs'));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'y4-direct-'));
const number='+251 70 000 0001',other='+251 70 000 0002';
async function main(){
 const s=system(tmp,'practice'),browser=await chromium.launch({headless:true});
 try{
   await s.seed();
   async function setup(n=number,h=n,group=false,old=false){
     const page=await browser.newPage();page.setDefaultTimeout(9000);
     await page.route('**/*',r=>r.request().url()==='https://web.whatsapp.com/'?
       r.fulfill({contentType:'text/html',body:'<style>img,.selectable-text{display:block;width:320px}</style>'+
       '<div id="main" '+(group?'data-chat-type="group"':'')+'><header><span title="'+h+'">'+h+'</span></header>'+
       '<div role="row" data-id="'+(old?'false_123@lid_start':'seed')+'"></div>'+
       '<footer><div role="textbox" aria-label="Type a message to '+n+'"></div></footer></div>'}):r.abort());
     await page.goto('https://web.whatsapp.com/');
     await page.evaluate(({number,other,photo})=>{
       window.accepted=[];window.halted=false;
       Object.defineProperty(window,'chrome',{value:{runtime:{id:'fixture',sendMessage:async m=>{
         if(m.op==='event')accepted.push(m);
         if(m.op==='stop')window.halted=true;
         return m.op==='bind'?{paired:true}:m.op==='draft'?{draft:'Ticket fixture'}:{state:'queued'};
       }}}});
       window.add=(index,label,kind='text')=>{
         const row=document.createElement('div'),wrapper=document.createElement('div');
         row.setAttribute('role','row');
         const id=kind==='legacy'?'false_123@lid_'+index:kind==='bad-id'?'tiny':index.toString(16).padStart(32,'0');
         wrapper.dataset.id=id;wrapper.dataset.testid='conv-msg-'+id+(kind==='bad-test'?'0':'');
         const author=kind==='wrong'?other:number;
         if(kind!=='absent')wrapper.setAttribute('aria-label',author+':');
         if(kind==='outgoing')wrapper.innerHTML='<i data-icon="msg-dblcheck"></i>';
         if(kind==='quoted')wrapper.innerHTML='<span class="quoted-message"></span>';
         if(!label)wrapper.innerHTML+='<div aria-label="Open picture"><img width="320" src="'+photo+'"></div>';
         else wrapper.innerHTML+='<span class="selectable-text" '+(kind==='absent'?'':'data-pre-plain-text="[09:32, 23/12/2026] '+(kind==='conflict'?other:author)+': "')+'>'+label+'</span>';
         row.append(wrapper,document.createTextNode(' '+new Date().toTimeString().slice(0,5)));
         document.querySelector('#main').append(row);
       };
     },{number,other,photo:'data:image/png;base64,'+card('whatsapp').toString('base64')});
     await page.addScriptTag({content:src});
     const reply=await page.evaluate(()=>yoasPersonal.bind('whatsapp','W-TEST','acbdacbdacbdacbd'));
     return {page,reply};
   }
   const {page,reply}=await setup();assert.match(reply,/Starting/);
   await page.evaluate(()=>{
     ['wrong','bad-id','bad-test','outgoing','absent','quoted','conflict'].forEach((type,i)=>add(20+i,'Wrong Name',type));
     add(70,'','wrong');add(71,'','absent');add(72,'','outgoing');
     add(1,'Demo Guest');add(1,'Demo Guest');add(2,'0700000001');add(3,'');
   });
   await page.waitForFunction(()=>accepted.length>=3);
   const list=await page.evaluate(()=>accepted);
   assert.equal(list.length,3);assert.equal(new Set(list.map(m=>m.route)).size,1);
   assert.equal(new Set(list.map(m=>m.part.id)).size,3);assert(list.every(m=>m.part.stable));
   assert(!JSON.stringify(list).includes(number));assert.equal(list[2].part.bytes,card('whatsapp').toString('base64'));
   for(const {route,part:p} of list)s.enqueue('whatsapp',{op:'message',route,message:p.id,
     text:p.text,bytes:p.bytes||'',sentMs:p.sentMs,stable:p.stable});
   await s.drain();const order=s.orders()[0];
   assert.equal(order.state,'approved');assert.equal(order.method,'sms');assert.equal(order.name,'Demo Guest');
   assert(order.draft.includes('TEST-'+order.ticket));assert.equal(s.counts().tickets,1);
   console.log('PASS synthetic modern WhatsApp chat, three separate fields, exact image, OCR, practice ledger and one draft.');
   assert.equal(await page.evaluate(()=>yoasPersonal.draft()),'Ticket fixture');
   await page.evaluate(other=>{document.querySelector('header span').textContent=other;},other);
   assert.doesNotMatch(await page.evaluate(()=>yoasPersonal.draft()),/Ticket fixture/);
   await page.waitForFunction(()=>halted);
   console.log('PASS wrong sender, conflicting metadata, replay, malformed IDs, outbound, quoted, unknown author and changed recipient.');
   for(const args of [[number,other],[number,number,true]]){
     const v=await setup(...args);assert.match(v.reply,/Open the approved/);await v.page.close();
   }
   const again=await setup();await again.page.evaluate(()=>add(1,'Demo Guest'));
   await again.page.waitForFunction(()=>accepted.length>0);
   const event=await again.page.evaluate(()=>accepted[0]);
   assert.equal(event.route,list[0].route);assert.equal(event.part.id,list[0].part.id);
   const legacy=await setup('Demo Contact','Demo Contact',false,true);
   await legacy.page.evaluate(()=>add(8,'Demo Guest','legacy'));await legacy.page.waitForFunction(()=>accepted.length>0);
   assert.equal(await legacy.page.evaluate(()=>accepted[0].part.stable),true);
   const unbound=await setup('Demo Contact','Demo Contact');
   await unbound.page.evaluate(()=>add(1,'Demo Guest'));await unbound.page.waitForFunction(()=>accepted.length>0);
   assert.equal(await unbound.page.evaluate(()=>accepted[0].part.stable),false);
   console.log('PASS persistent route and message key across pairing, legacy direct chat, blocked groups, mismatched header and name-only review.');
 }finally{await browser.close();s.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
 if(path.dirname(tmp)===path.resolve(os.tmpdir())&&path.basename(tmp).startsWith('y4-direct-'))fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
});
