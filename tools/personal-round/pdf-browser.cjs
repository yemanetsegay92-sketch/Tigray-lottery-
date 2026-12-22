'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {target,install,param,checkSources}=require('./pdf-fonts.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'yoas-font-check-'));
const src=path.join(root,'extension');
const standard=['Helvetica','Helvetica-Bold','Helvetica-Oblique','Helvetica-BoldOblique','Times-Roman','Times-Bold',
  'Times-Italic','Times-BoldItalic','Courier','Courier-Bold','Courier-Oblique','Courier-BoldOblique'];
function receipt(font){
 const lines=['Payer Name: Demo Guest','Payer Account: 1******6789','Receiver Account: 1******1234',
   'Transferred Amount: ETB 10.00','Reference: FT12345XXXXX','Transaction Date: 2026-12-21 10:19:18','Sender Bank: Awash Bank'];
 const stream='BT /F1 12 Tf 50 750 Td '+lines.map(s=>'('+s+') Tj 0 -20 Td').join(' ')+' ET';
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
   '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
   '<< /Type /Font /Subtype /Type1 /BaseFont /'+font+' >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let pdf='%PDF-1.4\n',refs='0000000000 65535 f \n';
 objs.forEach((s,i)=>{refs+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+s+'\nendobj\n';});
 return Buffer.from(pdf+'xref\n0 6\n'+refs+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n').toString('base64');
}
async function run(extension,before){
 const profile=path.join(root,'profile');
 const ctx=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
  args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--no-first-run']});
 try{
   let blocked=0;
   await ctx.route(/^https?:/,r=>{blocked++;return r.abort();});
   const w=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000});
   const page=await ctx.newPage(),log=[];
   page.on('console',m=>{if(/font|UnknownErrorException/i.test(m.text()))log.push(m.text().slice(0,160));});
   await page.goto(w.url().replace('ledger.js','offscreen.html'));
   await page.evaluate(()=>{
     const open=XMLHttpRequest.prototype.open,load=globalThis.fetch;
     globalThis.fontRequests=[];
     const observe=url=>{if(String(url).includes('/standard_fonts/'))fontRequests.push(String(url));};
     XMLHttpRequest.prototype.open=function(method,url,...rest){observe(url);return open.call(this,method,url,...rest);};
     globalThis.fetch=function(url,...rest){observe(url);return load.call(this,url,...rest);};
   });
   const fixture={account:'1234',route:'/web/conversations/SIM',armed:false,
     credit_fixture:{id:'test',cents:1000,state:'retry',job:{tail:'1234',attempts:3,due:123}}};
   if(before)await w.evaluate(v=>chrome.storage.local.set(v),fixture);
   const snap=()=>w.evaluate(async()=>{const {account,route,armed,credit_fixture}=await chrome.storage.local.get(null);return {account,route,armed,credit_fixture};});
   if(extension===src)assert.deepEqual(await snap(),fixture);
   const original=await snap();
   for(const font of before?['Helvetica']:standard){
     const fields=await page.evaluate(bytes=>readDocument({kind:'pdf',bytes}),receipt(font));
     assert.equal(fields.reference,'FT12345XXXXX',font);assert.equal(fields.amount,'10.00',font);
     const parsed=await page.evaluate(f=>Receipt.parse(f,{ft:'FT12345XXXXX',tail:'1234',cents:1000}).details,fields);
     assert.equal(parsed.sender,'Demo Guest');assert.equal(parsed.bank,'Awash Bank');
   }
   const loaded=await page.evaluate(()=>fontRequests);
   if(before){
     console.log('Unpatched warning',log[0]||'no log emitted');
     assert(log.some(x=>x.includes('standardFontDataUrl')));
   }else{
     assert.deepEqual(log,[]);assert(loaded.length>=12,'font loads '+loaded.length);
     assert(loaded.every(url=>url.startsWith(w.url().replace('ledger.js','vendor/standard_fonts/'))));
     const fonts=checkSources(extension).filter(n=>/\.(ttf|pfb)$/.test(n));
     const valid=await page.evaluate(async ns=>Promise.all(ns.map(async n=>{
       const res=await fetch(chrome.runtime.getURL('vendor/standard_fonts/'+n));return res.ok&&(await res.arrayBuffer()).byteLength>10000;
     })),fonts);
     assert.equal(valid.filter(Boolean).length,14);
     await page.close();
     for(const font of ['Helvetica','Courier','Times-Roman']){
       const f=await w.evaluate(bytes=>Bank.reader({kind:'pdf',bytes}),receipt(font));
       assert.equal(f.reference,'FT12345XXXXX');assert.equal(f.amount,'10.00');
     }
     assert.deepEqual(await snap(),original);assert.equal(blocked,0);
     console.log('PASS local reads for all 14 fonts, 12 PDF font variants, 3 service worker offscreen receipts, zero font warnings, zero network requests. Stored fixture unchanged.');
   }
 }finally{await ctx.close();}
}
(async()=>{
 if(process.argv.includes('--installed'))return run(target,false);
 fs.cpSync(target,src,{recursive:true});
 const off=path.join(src,'offscreen.js');
 fs.writeFileSync(off,fs.readFileSync(off,'utf8').replace('\n    '+param,''));
 await run(src,true);install(src,path.join(root,'saved'));await run(src,false);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
 if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('yoas-font-check-'))
   fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
});
