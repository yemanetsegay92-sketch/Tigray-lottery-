'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {quantityFor,amountFromText,extractOriginal,fileType}=require('../lib/yoas/receipt.cjs');
const {assertLab,eligible}=require('../lib/yoas/bridge.cjs');
const {message,env}=require('../tests/yoas/fixtures.cjs');
const {receive}=require('../lib/yoas/intake.cjs');

for(const n of [1,2,3,4,5])test('exact ETB amount buys '+n+' requested ticket(s) in the isolated calculation',()=>{
  const value=n*10;
  for(const text of ['Amount: ETB '+value+'.00','Transferred amount '+value+' Birr',
    'መጠን ገንዘብ፡ '+value+' ብር','Amount paid '+value+'.0 ETB']){
    const minor=amountFromText('Balance ETB 50000\nFee: 10 ETB\n'+text);
    assert.equal(minor,value*100);
    assert.equal(quantityFor(minor,10),n);
  }
});
test('unsupported amounts and contradictory or ambiguous OCR are never rounded',()=>{
  for(const text of ['Balance: 20 ETB','30 ETB','Amount: 10 USD','Amount 10',
    'Amount 10 ETB\nAmount 20 ETB','Amount: -10 ETB','Amount: 10.001 ETB',
    'Amount: 010 ETB','Amount: ETB 2O','Receipt # 40','Amount: ETB 50.00 plus tax',
    'Amount: 5,000 ETB','Amount: 10-20 ETB','Amount: ETB 50 USD'])
    assert.equal(amountFromText(text),null,text);
  for(const minor of [0,1,-1000,900,999,1001,1050,1500,4999,5001,6000,10000000,NaN,Infinity,null,'2000'])
    assert.equal(quantityFor(minor,10),null);
  for(const price of [0,5,10.01,'10',undefined])assert.equal(quantityFor(2000,price),null);
});
test('unsafe or oversized receipt inputs fail before OCR',async()=>{
  for(const [mime,header,size] of [['image/jpeg','ffd8ff',420*1024+1],['image/png','89504e470d0a1a0a',420*1024+1],
    ['application/pdf','255044462d',2*1024*1024+1]]){
    const buf=Buffer.alloc(size);Buffer.from(header,'hex').copy(buf);
    assert.equal(fileType(buf),mime);
    assert.equal((await extractOriginal(buf,10)).review,'receipt_format_or_size');
  }
  assert.equal(fileType(Buffer.from('not a receipt, even if named .jpg')),null);
});
test('the lab fails closed without a local demo DB, isolated switch and loopback transport',()=>{
  for(const url of ['https://example.invalid','http://localhost:7777','http://127.0.0.1:3030/path',
    'http://127.0.0.1:3000@invalid','http://127.0.0.1:8081'])
    assert.throws(()=>assertLab({projectId:'another-project'},url));
  assert.equal(eligible({name:'other',price:10},{}),false);
});
test('scheduled, implicit and forwarded events cannot reach the live document intake',async()=>{
  for(const change of [{is_from_offline:true},{forward_origin:{}},{sender_business_bot:{id:500}}]){
    const m=message(202,1,{...change,text:'Example Person',photo:[{file_id:'x'}]});
    assert.equal(await receive({business_message:m},{env,adminDb:assert.fail,api:{connection:assert.fail}}),true);
  }
});
test('a full inbox defers the ACK until the original file can be stored',async()=>{
  const {pullOne}=require('./yoas-desktop/app/sync.cjs');
  const {hash,now,TTL,accept}=require('./yoas-desktop/app/inbox.cjs');
  const {createStore}=require('./yoas-desktop/app/store.cjs');
  const store=createStore();
  const original=Buffer.from('original'),preview=Buffer.from('preview');
  accept(store.data,'other',{message_id:10,date:now()},{bytes:preview,original:Buffer.from('other')});
  store.data.rows[0].parts[0].image.size=32_000_000;
  const event={scope:'a'.repeat(64),mid:1,date:now(),kind:'message',count:1,digest:hash(original)};
  let acks=0;
  const call=async({op})=>{
    if(op==='next')return {item:{event}};
    if(op==='chunk')return {bytes:original.toString('base64')};
    assert.equal(op,'ack');acks++;return {acked:true};
  };
  const pull=()=>pullOne({call,store,signal:new AbortController().signal,keepOriginal:true,decode:async()=>preview});
  await assert.rejects(pull(),{code:'archiveFull'});
  assert.equal(acks,0);assert.equal(store.data.seen[event.scope+':1'],undefined);
  store.data.rows[0].first=now()-TTL;
  await pull();
  assert.equal(acks,1);
  assert.equal(store.data.rows[0].parts[0].image.original,original.toString('base64'));
});
test('a receipt after twenty parts remains available for review',()=>{
  const {fresh,accept,now,summarize}=require('./yoas-desktop/app/inbox.cjs');
  const db=fresh();
  for(let i=1;i<=20;i++)accept(db,'chat',{message_id:i,date:now(),fields:{flags:['limit'],phones:[],names:[]}});
  const original=Buffer.from('original');
  accept(db,'chat',{message_id:21,date:now()},{bytes:original,original});
  assert.equal(db.rows.length,2);
  assert.ok(db.rows.every(r=>summarize(r).state==='review'));
  assert.equal(db.rows[1].parts[0].image.original,original.toString('base64'));
});
