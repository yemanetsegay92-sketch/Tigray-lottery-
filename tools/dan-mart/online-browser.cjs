'use strict';
// Actual browser signing, form handling, queue and confirmation. Network intercepted, no account or payment.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const page=await browser.newPage({permissions:['clipboard-read','clipboard-write']});page.setDefaultTimeout(4500);
 const failures=[],orders=[];
 page.on('pageerror',e=>failures.push(e.message));
 let registered='';
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname;
  const js=body=>route.fulfill({contentType:'text/javascript',body,headers:{'access-control-allow-origin':'*'}});
  if(url.hostname==='www.gstatic.com'||p==='/firebase.js')return js('export const initializeApp=()=>({}),getApp=()=>({options:{}}),getAuth=()=>({}),getFirestore=0,doc=0,onSnapshot=0,onAuthStateChanged=0,sendEmailVerification=0,signInWithEmailAndPassword=0,signOut=0,browserSessionPersistence=0,setPersistence=0;');
  if(p.startsWith('/admin/js/'))return js(fs.readFileSync('.'+p,'utf8'));
  if(p==='/danmart'||p==='/danmart-test')return route.fulfill({contentType:'text/html',body:fs.readFileSync('admin/dan-mart.html','utf8')});
  if(p==='/api/admin/approvals'){
   const json=value=>route.fulfill({json:{ok:true,...value}});
   if(url.search)return json({tenantId:'staff'});
   const {action,lotteryId,publicKey,nonce,at,payload,signature}=request.postDataJSON();
   assert.equal(action,'danmart-online');
   assert(crypto.verify('sha256',Buffer.from(JSON.stringify([lotteryId,'operator-v1',publicKey,nonce,at,payload])),{key:crypto.createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64')));
   if(payload.op==='pair'){registered=publicKey;return json({paired:true})}
   if(registered!==publicKey||lotteryId!=='danmart-test')return json({ok:false,error:'station_revoked'});
   if(payload.op==='status')return json({revision:'1'});
   if(payload.op==='list')return json({scope:'telegram',workstation:'pc2',operator:'Operator',role:'employee',price:10,enabled:true,rows:[],sources:[],gaps:[],totals:{}});
   if(payload.op==='manual'){orders.push(payload);return json({id:'sample',state:'approved',reference:'FT0000000000'})}
   if(payload.op==='draft')return json({name:'Demo',phone:'0700000000',ticket:'000123',channel:'telegram',amount:10,draft:'Test ticket 000123'});
  }
  return route.abort();
 });
 await page.goto('https://example.test/danmart-test?operator=1');
 await page.fill('#pairCode','A'.repeat(32));await page.click('#pairing button');
 await page.waitForSelector('#work');
 await page.goto('https://example.test/danmart-test');
 for(const type of ['paste','drop','file']){
  await page.fill('#person','Demo');await page.fill('#phone','0700000000');
  if(type==='file')await page.setInputFiles('#file',{name:'demo.pdf',mimeType:'application/pdf',buffer:Buffer.from('demo')});
  else await page.evaluate(type=>{
   const transfer=new DataTransfer();transfer.items.add(new File(['demo'],'demo.png',{type:'image/png'}));
   document.getElementById('submit').dispatchEvent(type==='paste'?new ClipboardEvent(type,{bubbles:true,clipboardData:transfer}):new DragEvent(type,{bubbles:true,dataTransfer:transfer}));
  },type);
  await page.click('#submitButton');await page.getByText('COPY MESSAGE').click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Test ticket 000123');
 }
 assert.equal(orders.length,3);assert(orders.every(p=>p.platform==='telegram'&&p.bytes==='ZGVtbw=='));
 await page.goto('https://example.test/danmart?operator=1');await page.waitForSelector('#pairCode');
 assert.deepEqual(failures,[]);
 console.log('PASS browser signing, persistent pairing, separate registers, paste/drop/file, copy');
 }catch(e){throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
