'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {openLab}=require('./bridge-lab.cjs');
const {target,extractOriginal}=require('../../lib/yoas/receipt.cjs');
const {createBridge}=require('../../lib/yoas/bridge.cjs');
const {summarize,accept,now}=require('../../tools/yoas-desktop/app/inbox.cjs');
const {createStore,checkpoint}=require('../../tools/yoas-desktop/app/store.cjs');
const {controller}=require('../../tools/yoas-desktop/app/sync.cjs');
const {token,temp}=require('./fixtures.cjs');

function pdf(ref,amount,extra=''){
  // A synthetic PDF with a real text layer, no links and no bank data.
  const stream='BT /F1 16 Tf 30 730 Td (FICTIONAL RECEIPT - TEST ONLY) Tj '+
    '0 -40 Td (Reference '+ref+') Tj 0 -40 Td (Amount: ETB '+amount+') Tj '+
    '0 -40 Td ('+extra+') Tj ET';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let data='%PDF-1.4\n',index='xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((obj,i)=>{
    index+=String(data.length).padStart(10,'0')+' 00000 n \n';
    data+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  });
  return Buffer.from(data+index+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF\n');
}
async function png(ref='FT263194G9Q5'){
  const svg='<svg width="1150" height="360" xmlns="http://www.w3.org/2000/svg">'+
    '<rect width="100%" height="100%" fill="white"/><g font-family="DejaVu Sans" font-size="48" fill="black">'+
    '<text x="40" y="90">FICTIONAL RECEIPT</text><text x="40" y="190">Reference '+ref+'</text>'+
    '<text x="40" y="285">Amount: ETB 30.00</text></g></svg>';
  return require('sharp')(Buffer.from(svg)).png().toBuffer();
}
async function run(t,{db,http,call,incoming,fixtureMedia,until,next}){
  const lab=await openLab(db,http);t.after(()=>lab.close());
  const {bridge,counts}=lab;
  await t.test('even in demo mode the bridge rejects external origins and paths',()=>{
    for(const origin of ['https://example.invalid','http://localhost:8081',lab.origin+'/external',
      lab.origin+'@invalid',lab.origin+'?outside','http://127.0.0.1:80']){
      assert.throws(()=>createBridge({db,origin}));
    }
  });
  const signal=new AbortController().signal;
  const pending=async()=>!!(await next());
  const drain=(store,job=bridge)=>job.drain(store,signal,pending);
  const receiptRef=id=>db.collection('ticketRequests').doc(id);
  const disk=checkpoint(temp(t),token);
  const store=createStore(disk);
  const original=await png(),document=pdf('FT1234567891','20.00');
  fixtureMedia.scan=original;fixtureMedia.pdf=document;
  const file=(id,mime)=>({document:{mime_type:mime,file_id:id,file_unique_id:id}});
  await t.test('valid receipts are parsed in memory with actual OCR and PDF extraction',async()=>{
    const result=await extractOriginal(original,10);
    assert.equal(result.quantity,3,JSON.stringify(result));
    assert.equal(result.reference,'FT263194G9Q5');
    assert.equal((await extractOriginal(document,10)).quantity,2);
  });
  await t.test('two private chats flow automatically through the real webhook, queue and checkout',async()=>{
    await incoming(202,101,'Fiction Sample');
    await incoming(303,101,file('pdf','application/pdf'));
    await incoming(303,102,'ስመይ ሓጎስ ፈተና');
    await incoming(202,102,'0900000001');
    await incoming(202,103,{photo:[{width:1150,height:360,file_id:'scan',file_unique_id:'scan'}]});
    await incoming(303,103,'0700000002');
    await incoming(303,104,'0700000002');
    const sync=controller({call,store,bridge,interval:150,decode:process.platform==='win32'?undefined:async data=>data});
    try{
      sync.set(true);
      await until(()=>store.status==='connected'&&store.data.rows.length===2&&store.data.rows.every(r=>r.bridge));
    }finally{sync.shutdown();}
    assert.equal(store.data.duplicates,1);
    assert.equal(counts.checkout,2,JSON.stringify(store.data.rows.map(r=>r.bridge)));
    assert.equal(counts.provider,0);
    for(const row of store.data.rows){
      const summary=summarize(row),isPng=summary.names[0]==='Fiction Sample';
      const src=isPng?original:document;
      const saved=row.parts.find(part=>part.image).image;
      assert.deepEqual(Buffer.from(saved.original,'base64'),src);
      if(isPng&&process.platform==='win32')assert.notEqual(saved.original,saved.data);
      assert.ok(!JSON.stringify(summary).includes(saved.original));
      assert.ok(!fs.readFileSync(disk.file).includes(saved.original));
      assert.equal(row.bridge.status,'submitted');
      const order=(await receiptRef(row.bridge.requestId).get()).data();
      assert.equal(order.status,'pending');assert.deepEqual(order.ticketNumbers,[]);
      assert.equal(order.lotteryId,target);assert.equal(order.quantity,isPng?3:2);
      assert.equal(order.total,order.quantity*10);
      assert.equal(order.phone,isPng?'0900000001':'0700000002');
      assert.equal(order.name,isPng?'Fiction Sample':'ሓጎስ ፈተና');
      assert.deepEqual(lab.bucket.bytes(order.proofPath),src);
      assert.equal(order.receiptExtraction.ok,true);
      assert.ok((await db.collection('autoPaymentQueue').doc(row.bridge.requestId).get()).exists);
    }
    assert.equal(await next(),null);
  });
  assert.equal(counts.checkout,2);
  if(process.env.YOAS_UI_TEST==='1'){
    const sync=controller({call,store,bridge,interval:1000});
    const desk=require('../../tools/yoas-desktop/app/server.cjs').makeServer(store,sync);
    const local=await desk.start();
    try{
      sync.set(true);
      await until(()=>sync.state.lastSync&&store.status==='connected');
      await require('./dashboard.cjs').verifyBridge(local);
    }finally{sync.shutdown();desk.stop();}
  }
  await t.test('verified provider result goes through approval once, negative result never issues',async()=>{
    const [a,b]=[3,2].map(n=>store.data.rows.find(r=>r.bridge.quantity===n).bridge.requestId);
    const ok=await lab.verifyOrder(a,'FT263194G9Q5',30);
    assert.equal(ok.approved,1,JSON.stringify(ok));
    const order=(await receiptRef(a).get()).data();
    assert.equal(order.status,'approved');assert.equal(order.ticketNumbers.length,3);
    assert.equal((await lab.verifyOrder(a,'FT263194G9Q5',30)).processed,0);
    assert.equal(counts.provider,1);
    const mismatch=await lab.verifyOrder(b,'FT1234567891',10);
    assert.equal(mismatch.approved,0);
    assert.deepEqual((await receiptRef(b).get()).data().ticketNumbers,[]);
    assert.equal(counts.provider,2);
  });
  await t.test('desktop restart and replay cannot create another submission',async()=>{
    const restored=createStore(disk);
    await drain(restored);
    assert.equal(counts.checkout,2);
    const first=restored.data.rows[0];
    const id=first.bridge.requestId;
    delete first.bridge; // Simulate a lost local checkpoint after remote commit.
    await drain(restored);
    assert.equal(first.bridge.requestId,id);
    assert.equal(counts.checkout,2);
  });

  let serial=500;
  function matched(bytes,scope='chat'+(++serial)){
    const sample=createStore();
    const at=now();
    accept(sample.data,scope,{message_id:1,date:at,text:'Sample Customer'});
    accept(sample.data,scope,{message_id:2,date:at,text:'0900000003'});
    accept(sample.data,scope,{message_id:3,date:at},{bytes,original:bytes,document:true});
    return sample;
  }
  await t.test('unsupported amounts, timeouts, conflicts and withdrawn messages stay local',async()=>{
    const count=counts.policies;
    for(const [amount,extra] of [['15.00',''],['40.01',''],['70.00',''],['20.00','Amount: 50 ETB'],['10','Reference FT4444444444']]){
      const sample=matched(pdf('FT2000000001',amount,extra));
      await drain(sample);
      assert.equal(summarize(sample.data.rows[0]).state,'review');
    }
    const conflict=matched(pdf('FT2000000002','10'));
    accept(conflict.data,conflict.data.rows[0].scope,{message_id:4,date:now(),text:'Other Name'});
    await drain(conflict);
    assert.equal(summarize(conflict.data.rows[0]).state,'review');
    const old=matched(pdf('FT2000000003','10'));
    require('../../tools/yoas-desktop/app/inbox.cjs').expire(old.data,now()+86400);
    await drain(old);assert.equal(old.data.rows.length,0);
    const changed=matched(pdf('FT2000000004','10'));
    require('../../tools/yoas-desktop/app/inbox.cjs').invalidate(changed.data,changed.data.rows[0].scope,[3],'edited');
    await drain(changed);
    assert.ok(!JSON.stringify(changed.data.rows[0]).includes('original'));
    assert.equal(counts.policies,count);
  });
  await t.test('wrong lottery, changed price, paused activation and disabled receipt mode are blocked',async()=>{
    const before=counts.checkout;
    const beforeChanges=(await lab.settings.get()).data();
    for(const override of [{price:20},{name:'another lottery'},{status:'closed'},{cleanupInProgress:true},
      {approvalMode:'manual'},{paymentAccounts:[]}]){
      await lab.settings.set({...beforeChanges,...override});
      const sample=matched(pdf('FT3000000001','10'));
      await drain(sample);
      assert.equal(sample.data.rows[0].bridge.reason,'lottery_unavailable');
    }
    await lab.settings.set(beforeChanges);
    const activation=db.collection('autoApprovalActivations').doc(target);
    await activation.update({enabled:false});
    await drain(matched(pdf('FT3000000002','20')));
    await activation.update({enabled:true});
    await lab.settings.update({paymentEvidenceMode:'reference_only'});
    process.env.LOTTERY_CBE_TRANSACTION_NUMBER_ONLY_ENABLED='true';
    try{await drain(matched(pdf('FT3000000003','30')));}
    finally{delete process.env.LOTTERY_CBE_TRANSACTION_NUMBER_ONLY_ENABLED;await lab.settings.update({paymentEvidenceMode:'standard'});}
    assert.equal(counts.checkout,before);
  });
  await t.test('duplicate file and altered file with same reference do not reach checkout twice',async()=>{
    const before=counts.checkout;
    for(const bytes of [document,pdf('FT1234567891','20.00','Another rendering')]){
      const replay=matched(bytes);
      await drain(replay);
      assert.equal(replay.data.rows[0].bridge.reason,'duplicate_receipt');
    }
    assert.equal(counts.checkout,before);
  });
  await t.test('the original checkout commits even if its response disappears, then restart reconciles',async()=>{
    const before=counts.checkout;
    const bytes=pdf('FT4000000001','10');
    const sample=matched(bytes);
    const recoveryDisk=checkpoint(temp(t),token);
    recoveryDisk.save(sample.data);
    const lost=createBridge({db,origin:lab.origin,transport:async(url,options)=>{
      const response=await lab.transport(url,options);
      if(typeof options.body==='string'&&JSON.parse(options.body).proofUploadToken){
        assert.equal(response.status,200);
        await response.arrayBuffer();
        throw Error('Simulated lost HTTP response');
      }
      return response;
    }});
    await drain(sample,lost);
    assert.equal(sample.data.rows[0].bridge.status,'submitted');
    const restored=createStore(recoveryDisk);
    await drain(restored);
    assert.equal(restored.data.rows[0].bridge.requestId,sample.data.rows[0].bridge.requestId);
    assert.equal(counts.checkout,before+1);
    const id=restored.data.rows[0].bridge.requestId;
    assert.equal((await lab.verifyOrder(id,'FT4000000001',10,'offline')).manual_review,1);
    const order=(await receiptRef(id).get()).data();
    assert.equal(order.status,'pending');assert.deepEqual(order.ticketNumbers,[]);
    const checks=counts.provider;
    assert.equal((await lab.verifyOrder(id,'FT4000000001',10)).processed,0);
    assert.equal(counts.provider,checks);
  });
  await t.test('simultaneous devices plus same receipt produce only one request',async()=>{
    const bytes=pdf('FT5000000001','40');
    const first=matched(bytes),second=matched(bytes);
    const before=counts.checkout;
    await Promise.all([drain(first),drain(second)]);
    assert.deepEqual([first,second].map(s=>s.data.rows[0].bridge.status).sort(),['review','submitted']);
    assert.equal(counts.checkout,before+1);
    const id=[first,second].map(s=>s.data.rows[0].bridge.requestId).find(Boolean);
    const report=await lab.verifyOrder(id,'FT5000000001',40,'duplicate');
    assert.equal(report.approved,0);
    assert.deepEqual((await receiptRef(id).get()).data().ticketNumbers,[]);
  });
  await t.test('a queued withdrawal or a price change during upload prevents the final POST',async()=>{
    const before=counts.checkout;
    const sample=matched(pdf('FT6000000001','50'));
    let probes=0;
    await bridge.drain(sample,signal,async()=>++probes===2);
    assert.equal(sample.data.rows[0].bridge,undefined);
    const change=createBridge({db,origin:lab.origin,transport:async(url,options)=>{
      const response=await lab.transport(url,options);
      if(url.endsWith('/private-upload'))await lab.settings.update({price:50});
      return response;
    }});
    try{await drain(sample,change);}finally{await lab.settings.update({price:10});}
    assert.equal(sample.data.rows[0].bridge.reason,'lottery_unavailable');
    assert.equal(counts.checkout,before);
  });
  await t.test('a row changed during the last pending check cannot submit',async()=>{
    const before=counts.checkout;
    const sample=matched(pdf('FT6000000002','20'));
    let probes=0;
    await bridge.drain(sample,signal,async()=>{
      if(++probes===3)accept(sample.data,sample.data.rows[0].scope,{message_id:4,date:now(),text:'Second Customer'});
      return false;
    });
    assert.equal(probes,3);
    assert.equal(summarize(sample.data.rows[0]).state,'review');
    assert.equal(counts.checkout,before);
  });
  await t.test('uncertain dispatch never repeats a final POST after a crash',async()=>{
    const sample=matched(pdf('FT7000000001','50'));
    let tries=0;
    const before=counts.checkout;
    const unavailable=createBridge({db,origin:lab.origin,transport:(url,options)=>{
      if(typeof options.body==='string'&&JSON.parse(options.body).proofUploadToken){tries++;throw Error('Interrupted');}
      return lab.transport(url,options);
    }});
    await drain(sample,unavailable);
    assert.equal(sample.data.rows[0].bridge.reason,'uncertain_submission');
    delete sample.data.rows[0].bridge;
    sample.data.rows[0].flags=[];
    await drain(sample,unavailable);
    assert.equal(sample.data.rows[0].bridge.reason,'uncertain_submission');
    assert.equal(tries,1);assert.equal(counts.checkout,before);
  });
  await t.test('a price change inside checkout or a changed quantity cannot commit',async()=>{
    const before=(await db.collection('ticketRequests').get()).size;
    const sample=matched(pdf('FT7000000002','20'));
    let changed=false;
    lab.bucket.onFinalRead(async()=>{await lab.settings.update({price:20});changed=true;});
    try{await drain(sample);}finally{lab.bucket.onFinalRead(null);await lab.settings.update({price:10});}
    assert.ok(changed);
    assert.equal(sample.data.rows[0].bridge.reason,'checkout_changed');
    const altered=matched(pdf('FT7000000003','20'));
    const job=createBridge({db,origin:lab.origin,transport:(url,options)=>{
      if(typeof options.body==='string'&&JSON.parse(options.body).proofUploadToken){
        options.body=JSON.stringify({...JSON.parse(options.body),quantity:1});
      }
      return lab.transport(url,options);
    }});
    await drain(altered,job);
    assert.equal(altered.data.rows[0].bridge.reason,'checkout_changed');
    assert.equal((await db.collection('ticketRequests').get()).size,before);
  });
  await t.test('five-ticket cap reaches the existing payment engine, only the pinned lottery was used',async()=>{
    const sample=matched(pdf('FT8000000001','50'));
    await drain(sample);
    const {requestId}=sample.data.rows[0].bridge;
    const report=await lab.verifyOrder(requestId,'FT8000000001',50);
    assert.equal(report.approved,1,JSON.stringify(report));
    const order=(await receiptRef(requestId).get()).data();
    assert.equal(order.quantity,5);assert.equal(order.ticketNumbers.length,5);
    const docs=await db.collection('ticketRequests').get();
    assert.equal(docs.size,5);
    assert.equal(new Set(docs.docs.flatMap(doc=>doc.data().ticketNumbers)).size,8);
    assert.equal((await lab.settings.get()).data().nextTicketNumber,9);
    assert.ok(docs.docs.every(doc=>doc.data().lotteryId===target));
    assert.equal((await db.collection('lotteries').get()).size,1);
    assert.equal(counts.provider,5);
  });
  delete process.env.YOAS_BRIDGE_LAB;
  await require('./submission-cases.cjs').run(t,{lab,db,http,incoming,call,fixtureMedia,until,next,pdf,png});
}
module.exports={run,pdf};
