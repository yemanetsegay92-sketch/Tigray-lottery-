'use strict';
const path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const kit=path.resolve(process.env.Y4_KIT||'test-artifacts/station-release');
const load=f=>require(path.join(kit,f));
load('collector/parser.js');load('collector/store.js');
const {principal}=load('domain/amount.cjs'),{amountFromText}=load('lib/media.cjs');
const parse=s=>principal(s,amountFromText);
const url='https://apps.cbe.com.et:100/BranchReceipt/FT1234567890&00005555';
const sms='Dear Demo Guest, your Account 1********5555 has been credited with ETB 10. Your Current Balance is ETB 599.00. Thank you for Banking with CBE! for Reciept ';
test('BranchReceipt, original legacy and v2 grammar',()=>{
 const res=CBE.parse(sms+url,'5555',url);assert.equal(res.ft,'FT1234567890');assert.equal(res.cents,1000);
 assert.equal(CBE.parse(sms,'5555',url).format,'branch');
 assert.equal(CBE.parse(sms+url,'5555').ft,res.ft);
 assert.equal(CBE.link('https://apps.cbe.com.et:100/?id=FT123456789000005555','5555').format,'direct');
 assert.equal(CBE.link('https://mbreciept.cbe.com.et/v2-DemoOnlyMixEdTest001','5555').format,'v2');
});
test('reject untrusted URLs, second reference, mismatched accounts, reversals and deceptive text',()=>{
 for(const bad of [url+'?q',url+'/',url+'#',url.replace('https','http'),url.replace(':100',''),url.replace('cbe.com.et','cbe.com.et.fake'),url.replace('5555','3333'),url.replace('&','%26'),url.replace('FT','XX'),url+'6666']){
   assert(!CBE.link(bad,'5555'));assert(!CBE.parse(sms+bad,'5555'));
 }
 assert(!CBE.parse(sms+url,'5555',url.replace('FT12','FT00')));
 for(const s of [sms.replace('5555','1111'),sms.replace('Dear Demo','Dear Reversed Demo'),sms.replace('credited','debited'),sms+'another receipt ',sms+'OTP '])
   assert(!CBE.parse(s+url,'5555'));
});
test('duplicate messages and retry schedule, no HTTP calls',async()=>{
 const row=await CBE.row(CBE.parse(sms+url,'5555'),'5555');
 const first=Book.collect({},[row],{tail:'5555',now:1000});assert.equal(first.added,1);
 const data={account:'5555',...first.patch};assert.equal(Book.collect(data,[row],{tail:'5555'}).added,0);
 const [k,r]=Book.due(data,1001)[0];assert.equal(r.ft,'FT1234567890');
 const item=Book.settle(data,k,{retry:true,reason:'Offline'},2000)[k];assert.equal(item.state,'retry');assert.equal(item.job.due,32000);
 const collision=await CBE.row(CBE.parse(sms.replace('ETB 10','ETB 11')+url,'5555'),'5555');
 assert(Book.collect(data,[collision],{tail:'5555'}).patch[k].conflict);
});
test('BOA debit principal and ambiguous principals',()=>{
 assert.deepEqual(parse('Balance ETB 22\nETB 10.00 debited\nFee ETB 0.50'),{amount:1000,debit:true});
 assert.equal(parse('ETB 2500.00 debited').amount,250000);
 assert.equal(parse('Amount: ETB 10.00').amount,1000);
 for(const bad of ['ETB 1x0.00 debited','Balance ETB 10.00 debited','ETB 10.00 debited\nETB 0.5 debited','ETB 10.00 debited\nFailed','ETB 10.00 debited\nAmount: ETB 20.00','VAT ETB 10.00','ETB 10.00 debit'])assert.equal(parse(bad).amount,null);
});
test('a misread FI prefix must stay in review instead of being guessed',async()=>{
 const {extractReferenceFromReceipt}=load('lib/cbe-receipt-reference.js');
 const r=await extractReferenceFromReceipt({buffer:Buffer.from('fictional'),mime:'image/png',bank:'cbe',recognizeImage:async()=> 'Reference FI26316BDP1Q'});
 assert(!r.ok);
});
test('CSV text, dates, omitted references, normalization and row validation',()=>{
 const csv=load('previous.js');
 const {clean}=load('domain/history.cjs')({insist:(ok,m)=>assert(ok,m)});
 const r=csv('\uFEFFCustomer Name,Phone Number,Original Ticket Number,Sale Date\r\n"Demo, Guest",+251700000003,00003,2026-03-02')[0];
 assert.equal(clean(r,0).ticket,'00003');assert.equal(clean(r,0).phone,'0700000003');assert.equal(clean(r,0).reference,'');
 assert.throws(()=>clean({...r,ticket:3},0));assert.throws(()=>clean({...r,saleDate:'2026-02-29'},0));
 assert.throws(()=>csv('name,phone,ticket,reference,saleDate\nA,1,3,,2026-03-02\nB,2,00003,,2026-03-02'));
 assert.throws(()=>csv('name,phone,ticket,reference,saleDate\nA,1,3,ref-a,2026-03-02\nB,2,4,REF-A,2026-03-02'));
});
