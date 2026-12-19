'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {token,temp}=require('./fixtures.cjs');
const {pilot,grantRef,target,action}=require('../../lib/yoas/pilot.cjs');
const {mailbox}=require('../../lib/yoas/queue.cjs');
const {seconds,TTL}=require('../../lib/yoas/settings.cjs');
const {prepare}=require('../../lib/yoas/proof-store.cjs');
const {controller,pullOne}=require('../../tools/yoas-desktop/app/sync.cjs');
const {submission}=require('../../tools/yoas-desktop/app/submission.cjs');
const {createStore,checkpoint}=require('../../tools/yoas-desktop/app/store.cjs');
const {summarize}=require('../../tools/yoas-desktop/app/inbox.cjs');

async function run(t,{lab,db,http,incoming,call,fixtureMedia,until,next,pdf,png}){
  const endpoint=lab.origin+'/api/customer/create-request';
  const signal=new AbortController().signal;
  const auth={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const request=(body,headers=auth)=>http(endpoint,{method:'POST',headers,body:JSON.stringify(body),redirect:'error'});
  const post=async ids=>{
    const res=await request({action,ids});
    assert.equal(res.status,200);
    return res.json();
  };
  const names=['YOAS_PURCHASE_ENABLED','YOAS_PURCHASE_TARGET','YOAS_PURCHASE_CHAT_ID','YOAS_PURCHASE_RUN','YOAS_TEST_CHAT_IDS'];
  const restore=names.map(k=>[k,process.env[k]]);
  const grant=grantRef(db);
  t.after(async()=>{
    for(const [k,v] of restore){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await grant.delete();
  });
  async function verify(...args){
    // Only the simulated bank worker requires the lab-only execution guard.
    process.env.YOAS_BRIDGE_LAB='true';
    try{return await lab.verifyOrder(...args);}finally{delete process.env.YOAS_BRIDGE_LAB;}
  }
  const count=async()=>(await db.collection('ticketRequests').get()).size;
  const pending=async()=>(await db.collection('yoasPendingProofs').get()).size;
  const fakeIds=['a'.repeat(64)];
  let seq=2000;
  async function authorize(){
    const run=randomBytes(16).toString('hex');
    Object.assign(process.env,{YOAS_TEST_CHAT_IDS:'202',YOAS_PURCHASE_ENABLED:'true',
      YOAS_PURCHASE_CHAT_ID:'202',YOAS_PURCHASE_TARGET:target,YOAS_PURCHASE_RUN:run});
    const p=pilot();
    const data={enabled:true,lotteryId:target,price:10,device:p.device,mailbox:p.box,run,
      opensAt:new Date(Date.now()-60000),closesAt:new Date(Date.now()+600000)};
    await grant.set(data);
    return {p,data};
  }
  async function deliver(bytes,mime='application/pdf',date=seconds()){
    const file='original'+(++seq);
    fixtureMedia[file]=bytes;
    const ids=[++seq,++seq,++seq];
    await incoming(202,ids[0],'ስመይ ሓጎስ ፈተና',date);
    await incoming(202,ids[1],{document:{file_id:file,file_unique_id:file,mime_type:mime}},date);
    await incoming(202,ids[2],'+251 700 000 002',date);
    return ids;
  }
  async function receive(store=createStore(),keepOriginal=true){
    while(await pullOne({store,call,signal,keepOriginal,decode:async b=>b})){}
    return store.data.rows[0]?.parts.map(x=>x.source)??[];
  }
  async function order(ref,amount='20'){
    await authorize();
    await deliver(pdf(ref,amount));
    return receive();
  }
  await t.test('secure path is disabled by default, in previews, for multiple chats and without the paired device',async()=>{
    delete process.env.YOAS_PURCHASE_ENABLED;
    const input={action,ids:fakeIds};
    assert.equal((await request(input)).status,404);
    const {p,data}=await authorize();
    for(const [key,value] of [['VERCEL_ENV','preview'],['YOAS_PURCHASE_TARGET','other'],
      ['YOAS_TEST_CHAT_IDS','202,303'],['YOAS_PURCHASE_CHAT_ID','303'],['YOAS_PURCHASE_ENABLED','false']]){
      const prior=process.env[key];process.env[key]=value;
      try{assert.equal((await request(input)).status,404);}finally{process.env[key]=prior;}
    }
    for(const headers of [{...auth,Authorization:'Bearer '+randomBytes(32).toString('base64url')},{...auth,origin:'https://example.invalid'}])
      assert.equal((await request(input,headers)).status,401);
    for(const extra of [{quantity:5},{name:'Other User'},{lotteryId:'other'},{phone:'0900000001'},
      {proofUploadToken:'x'},{ids:[]},{ids:['untrusted']},{ids:[...fakeIds,...fakeIds]}])
      assert.equal((await request({...input,...extra})).status,400);
    for(const override of [{enabled:false},{device:'other'},{mailbox:'other'},{run:'expired'},
      {price:20},{closesAt:new Date(0)},{closesAt:new Date(Date.now()+TTL*1000)}]){
      await grant.set({...data,...override});
      assert.equal((await post(fakeIds)).reason,'pilot_disabled');
    }
    await grant.delete();
    assert.equal((await post(fakeIds)).reason,'pilot_disabled');
    assert.equal(await pending(),0);
    assert.equal(await count(),5);
    assert.equal((await mailbox(db,p.box).where('batch','==',p.batch).get()).size,0);
  });
  await t.test('ordinary intake and messages before authorization cannot become purchases',async()=>{
    await authorize();
    await deliver(pdf('FT1100000001','30'),'application/pdf',seconds()-300);
    assert.ok((await receive()).every(id=>id===undefined));
    await deliver(pdf('FT1100000002','30'));
    const store=createStore();
    assert.ok((await receive(store,false)).every(id=>id===undefined));
    await submission(token,assert.fail).drain(store,signal,async()=>false);
    assert.equal(await count(),5);
  });
  await t.test('production handler with fictional Telegram events stores original privately and replays after lost response',async()=>{
    const {p}=await authorize();
    const bytes=await png('FT263194G9Q6');
    await deliver(bytes,'image/png');
    await incoming(202,++seq,'0700000002');
    const disk=checkpoint(temp(t),token);
    const store=createStore(disk);
    let sends=0,ids,seen;
    const bridge=submission(token,async(url,options)=>{
      assert.equal(url,'https://www.tigraylottery.com/api/customer/create-request');
      assert.equal(options.redirect,'error');
      const body=JSON.parse(options.body);
      assert.deepEqual(Object.keys(body),['action','ids']);
      assert.equal(body.ids.length,3);
      assert.ok(body.ids.every(x=>/^[0-9a-f]{64}$/.test(x)));
      ids=body.ids;
      const response=await http(endpoint,options);
      seen=await response.clone().json();
      if(++sends===1){await response.arrayBuffer();throw Error('Simulate lost connection after commit');}
      return response;
    });
    const sync=controller({call,store,bridge,interval:100,decode:async b=>b});
    try{
      sync.set(true);
      await until(()=>store.data.rows[0]?.bridge&&store.status==='connected');
      if(process.env.YOAS_UI_TEST==='1'){
        const desk=require('../../tools/yoas-desktop/app/server.cjs').makeServer(store,sync);
        const url=await desk.start();
        try{await require('./dashboard.cjs').verifyPilot(url);}finally{desk.stop();}
      }
    }finally{sync.shutdown();}
    assert.deepEqual(seen,{status:'submitted',quantity:3,amountMinor:3000});
    assert.equal(sends,2);assert.equal(store.data.duplicates,1);
    const row=store.data.rows[0],view=summarize(row);
    assert.equal(view.bridge.pilot,true);
    assert.equal(view.bridge.status,'submitted');
    assert.ok(!ids.some(id=>JSON.stringify(view).includes(id)));
    assert.ok(!JSON.stringify(view).includes(p.batch));
    const matches=(await db.collection('ticketRequests').get()).docs.filter(doc=>
      doc.data().receiptExtraction?.reference==='FT263194G9Q6');
    assert.equal(matches.length,1);
    const order=matches[0].data();
    assert.equal(order.lotteryId,target);assert.equal(order.status,'pending');
    assert.equal(order.quantity,3);assert.equal(order.price,10);
    assert.equal(order.phone,'0700000002');assert.equal(order.name,'ሓጎስ ፈተና');
    assert.equal(order.telegramChatId,undefined);
    assert.deepEqual(order.ticketNumbers,[]);
    assert.deepEqual(lab.bucket.bytes(order.proofPath),bytes);
    assert.equal(await pending(),0);
    assert.equal((await db.collection('autoPaymentQueue').doc(matches[0].id).get()).exists,true);
    const events=await mailbox(db,p.box).where('batch','==',p.batch).get();
    assert.equal(events.size,4);
    for(const doc of events.docs){
      assert.equal(doc.data().sort,undefined);assert.ok(doc.data().blob);
      assert.ok(!doc.data().blob.includes('0700000002'));
      assert.ok(doc.data().expiresAt.toMillis()<=Date.now()+TTL*1000);
    }
    const restored=createStore(disk);
    await bridge.drain(restored,signal,async()=>false);
    assert.equal(sends,2);
    assert.equal((await post(ids)).status,'submitted');
    assert.equal(await count(),6);
    assert.equal((await verify(matches[0].id,'FT263194G9Q6',30)).approved,1);
    assert.equal((await verify(matches[0].id,'FT263194G9Q6',30)).processed,0);
  });
  await t.test('wrong batch, omitted conflicts, replayed references and unsupported amounts fail closed',async()=>{
    const before=await count(),paths=lab.bucket.paths().sort();
    const prior=await order('FT1100000003');
    const current=await order('FT1100000004');
    assert.equal((await post(prior)).reason,'conversation_changed');
    await incoming(202,++seq,'Second Person');
    assert.equal((await post(current)).reason,'conversation_changed');
    await receive();
    assert.equal((await post(current)).reason,'conversation_changed');
    assert.equal((await post(await order('FT263194G9Q6','30'))).reason,'duplicate_receipt');
    assert.equal((await post(await order('FT1100000005','15'))).reason,'unsupported_amount');
    assert.equal(await count(),before);assert.deepEqual(lab.bucket.paths().sort(),paths);
  });
  await t.test('revocation, price changes, edits and replaced bytes during checkout leave no order or orphan',async()=>{
    const before=await count(),paths=lab.bucket.paths().sort();
    for(const change of ['revoke','price','edit','bytes']){
      const ids=await order('FT22'+String(seq).padStart(8,'0'));
      const mediaId=seq-1;
      let ran=false;
      lab.bucket.onFinalRead(async()=>{
        ran=true;
        if(change==='revoke')await grant.update({enabled:false});
        if(change==='price')await lab.settings.update({price:20});
        if(change==='edit'){
          const p=pilot();
          const group=await mailbox(db,p.box).where('batch','==',p.batch).get();
          const {readEvent,queue}=require('../../lib/yoas/queue.cjs');
          const doc=group.docs.find(d=>readEvent(p.cfg,d).mid===mediaId);
          const e=readEvent(p.cfg,doc);
          await queue(db,p.cfg).put(p.box,doc.id,{kind:'edited',date:seconds(),scope:e.scope,mid:e.mid,batch:p.batch});
        }
        if(change==='bytes'){
          const added=lab.bucket.paths().find(x=>!paths.includes(x));
          const bytes=lab.bucket.bytes(added);
          const at=bytes.indexOf('20)');
          assert.ok(at>0);bytes[at]=0x35;
        }
      });
      try{
        const response=await post(ids);
        assert.ok(ran);assert.equal(response.status,'review',change);
        assert.equal(await count(),before);
        assert.equal(await pending(),0);
        assert.deepEqual(lab.bucket.paths().sort(),paths);
      }finally{
        lab.bucket.onFinalRead(null);
        await lab.settings.update({price:10});
        if(await next())await receive();
      }
    }
  });
  await t.test('simultaneous attempts make exactly one order and an unavailable provider cannot approve it',async()=>{
    const ids=await order('FT1100000006','50');
    const before=await count();
    const pair=await Promise.all([post(ids),post(ids)]);
    assert.ok(pair.some(r=>r.status==='submitted'),JSON.stringify(pair));
    assert.equal(await count(),before+1);
    assert.equal((await post(ids)).quantity,5);
    const docs=(await db.collection('ticketRequests').get()).docs.filter(x=>
      x.data().receiptExtraction?.reference==='FT1100000006');
    assert.equal(docs.length,1);
    assert.equal((await verify(docs[0].id,'FT1100000006',50,'offline')).approved,0);
    assert.deepEqual((await docs[0].ref.get()).data().ticketNumbers,[]);
    assert.equal(await pending(),0);
  });
  await t.test('interrupted upload is reclaimed after the deadline without touching committed receipts',async()=>{
    const paths=lab.bucket.paths().sort();
    const handle=prepare(db,pdf('FT1100000007','10'),'application/pdf');
    await handle.ref.create(handle.record);await handle.write();
    await call({op:'next',sweep:true},signal);
    assert.equal(await pending(),1);
    await handle.ref.update({deadline:new Date(Date.now()-1000)});
    await call({op:'next',sweep:true},signal);
    assert.equal(await pending(),0);
    assert.deepEqual(lab.bucket.paths().sort(),paths);
  });
}
module.exports={run};
