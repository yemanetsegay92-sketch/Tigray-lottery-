'use strict';
// Only invoked by the local emulator test. Every request is intercepted.
const assert=require('node:assert/strict');
module.exports=async function browser({run,db,identity,initData,env,admin,gm,verify,pic}){
 const chromium=require('playwright').chromium;
 const b=await chromium.launch({args:['--use-fake-ui-for-media-stream']});
 try{
  const context=await b.newContext({permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   const js=body=>route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body});
   const auth="export const auth={authStateReady:async()=>{},currentUser:{getIdToken:async()=>'fixture'}};";
   if(path==='/firebase.js'||path.endsWith('/firebase-admin-browser.js'))return js(auth);
   if(path.endsWith('/firebase-auth.js'))return js('export const getAuth=()=>({}),signInWithEmailAndPassword=async a=>a.currentUser={getIdToken:async()=>"fixture"},signOut=()=>{},setPersistence=()=>{},browserSessionPersistence={};');
   if(path.endsWith('/firebase-app.js'))return js('export const getApp=()=>({options:{}}),initializeApp=()=>({});');
   if(path.endsWith('/telegram-web-app.js'))return js('window.Telegram={WebApp:{ready(){},expand(){},initData:'+JSON.stringify(initData)+'}}');
   if(path==='/api/admin/approvals'){
    if(req.method()==='GET')return route.fulfill({json:{ok:true,tenantId:'fixture'}});
    const body=req.postDataJSON();
    if(body.mode==='web')return route.fulfill({json:{ok:false,error:'Unauthorized'}});
    try{
     const actor=body.mode==='telegram'?await identity(db,null,null,body):body.mode==='manager'?gm:admin;
     return await route.fulfill({json:{ok:true,...await run(db,actor,body.payload,{env,verify})}});
    }catch(e){errors.push(e.message);return route.fulfill({json:{ok:false,error:'Test failed'}})}
   }
   if(path==='/danmart4')return route.fulfill({path:'danmart4.html'});
   if(['/admin/js/danmart4.js','/admin/admin.css'].includes(path))return route.fulfill({path:path.slice(1)});
   return route.abort();
  });
  const url='https://fixture.invalid/danmart4';
  await page.goto(url+'#tgWebAppData=fixture');
  await page.fill('#customer','Browser Guest');await page.fill('#phone','0700000008');
  const assigned=new Set((await db.collection('tickets').get()).docs.map(d=>d.data().label));
  const choice=Array.from({length:9},(_,i)=>String(900001+i)).find(x=>!assigned.has(x));
  await page.fill('#preferred',[...assigned][0]);await page.waitForSelector('#availability:has-text("Unavailable")');
  await page.fill('#preferred',choice);await page.waitForSelector('#availability:has-text("Available.")');
  await page.locator('#submission').evaluate((form,png)=>{
   const data=new DataTransfer();
   data.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'receipt.png',{type:'image/png'}));
   document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data}));
  },pic);
  await page.click('#submit');await page.click('#copy');
  const copied=await page.evaluate(()=>navigator.clipboard.readText());
  assert(copied.includes("Ticket Number: "+choice));
  assert.match(copied,/Browser Guest[\s\S]*Ticket Number: 90000[1-9][\s\S]*APPROVED/);
  assert.equal(await page.inputValue('#customer'),'');
  assert.equal(await page.isVisible('#manage'),false);
  await page.reload();await page.fill('#search','Browser Guest');await page.click('#lookup button');
  await page.locator('article').filter({hasText:'Browser Guest'}).getByText('Show confirmation').click();
  await page.waitForSelector('#message');assert.equal(await page.inputValue('#message'),copied.replaceAll('\r\n','\n'));
  await page.goto(url+'?manager=1');await page.click('summary');await page.waitForSelector('#pause');
  await page.goto(url);await page.fill('#email','admin@example.invalid');await page.fill('#pass','fixture');await page.click('#signin button');
  await page.fill('#preferred',choice);await page.waitForSelector('#availability:has-text("Unavailable")');
  await page.click('summary');await page.click('#report');await page.waitForFunction(()=>document.querySelector('#daily').textContent.includes('ETB'));
  assert.match(await page.textContent('#summary'),/12,500 ETB/);
  assert.equal(await page.isVisible('#start'),false);assert.deepEqual(errors,[]);
  console.log('Chromium passed receipt paste, Telegram submission, clipboard copy, retrieval and reports');
 }finally{await b.close()}
};
