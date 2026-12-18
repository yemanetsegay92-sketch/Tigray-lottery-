'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {env,token,card,message,temp}=require('../tests/yoas/fixtures.cjs');
const {settings,sha,seconds,TTL,LIMIT}=require('../lib/yoas/settings.cjs');
const {receive,reader}=require('../lib/yoas/intake.cjs');
const {fresh,accept,summarize,expire,close,invalidate}=require('./yoas-desktop/app/inbox.cjs');
const {checkpoint,createStore}=require('./yoas-desktop/app/store.cjs');
const {channel,pullOne,controller}=require('./yoas-desktop/app/sync.cjs');
const {device}=require('./yoas-desktop/app/device.cjs');
const {parse}=require('./yoas-desktop/app/parse.cjs');
const {dimensions}=require('./yoas-desktop/app/image.cjs');
const {setTimeout:wait}=require('node:timers/promises');

test('production opt-in, explicit testers and independent device key are mandatory',()=>{
  for(const overrides of [{VERCEL_ENV:'preview'},{YOAS_INTAKE_ENABLED:'false'}])
    assert.equal(settings({...env,...overrides}),null);
  for(const overrides of [{YOAS_OWNER_ID:'0'},{YOAS_TEST_CHAT_IDS:''},{YOAS_TEST_CHAT_IDS:'101'},
    {YOAS_TEST_CHAT_IDS:'*'},{YOAS_TEST_CHAT_IDS:'202,303,'},{YOAS_DEVICE_SHA256:env.YOAS_QUEUE_KEY_HEX},
    {TELEGRAM_ADMIN_WEBHOOK_SECRET:''},{YOAS_QUEUE_KEY_HEX:'x'}])
    assert.throws(()=>settings({...env,...overrides}));
  const cfg=settings(env);
  assert.ok(cfg.authorize('Bearer '+token));
  assert.equal(cfg.authorize('Bearer '+env.YOAS_DEVICE_SHA256),false);
  assert.equal(cfg.authorize(token),false);
  assert.notEqual(cfg.chats.get(202),settings({...env,YOAS_OWNER_ID:'102'}).chats.get(202));
});
test('ignored senders, commands and protected content cause no external reads',async()=>{
  const base=message(202,7,'Fiction Example');
  const deps={env,api:{connection:assert.fail,download:assert.fail},adminDb:assert.fail};
  for(const change of [{chat:{id:202,type:'group'}},{from:{id:101,is_bot:false}},
    {from:{id:202,is_bot:true}},{forward_origin:{}},{has_protected_content:true},{sender_business_bot:{}},
    {via_bot:{}},{business_connection_id:''},{message_id:0},{date:seconds()-TTL},
    {text:' /demo'},{text:'/start'},{text:'thanks'},{text:undefined,voice:{}}]){
    assert.ok(await receive({business_message:{...base,...change}},deps));
  }
  assert.equal(await receive({business_message:message(404,1,'Name Example')},deps),false);
  assert.equal(await receive({business_message:base},{...deps,env:{}}),false);
});
test('verify owner, connection and enabled status before any file access or database work',async()=>{
  for(const change of [null,{user:{id:102}},{is_enabled:false},{id:'other'}]){
    const api={connection:async()=>change&&({id:'fixture',user:{id:101},is_enabled:true,...change}),download:assert.fail};
    assert.ok(await receive({business_message:message(202,10,{photo:[{file_id:'test'}]})},
      {env,api,adminDb:assert.fail}));
  }
});
test('image limits, path confinement and partial downloads',async()=>{
  const api=reader('fixture',assert.fail);
  for(const file of [{},{file_id:'a',file_size:LIMIT+1},{file_id:'a',width:9000,height:9000}])
    assert.equal(await api.download(file),null);
  const file={file_id:'a'};
  for(const path of ['../outside.png','https://example.invalid/1.png','photos/1.png?x=y']){
    const blocked=reader('fixture',async()=>Response.json({ok:true,result:{file_path:path}}));
    assert.equal(await blocked.download(file),null);
  }
  const client=reader('fixture',async(url,options)=>{
    assert.equal(options.redirect,'error');
    return url.endsWith('/getFile')?Response.json({ok:true,result:{file_path:'photos/1.png',file_size:25}}):
      new Response('short');
  });
  await assert.rejects(client.download(file),/Incomplete/);
  assert.ok(dimensions(card));
  const bomb=Buffer.from(card);
  bomb.writeUInt32BE(300000,16);
  assert.equal(dimensions(bomb),false);
});
test('English, Tigrinya, local and international mobile forms, ambiguity',()=>{
  for(const input of ['+251 (0) 900-000-001','00251 900 000 001','0900000001','251900000001'])
    assert.deepEqual(parse(input).phones,['0900000001']);
  assert.deepEqual(parse('ስመይ፡ ሓጎስ ፈተና። ቁጽሪ ስልኪ 0700000002'),
    {names:['ሓጎስ ፈተና'],phones:['0700000002'],flags:[]});
  assert.ok(parse('phone 0900123').flags.includes('invalidPhone'));
  assert.ok(parse('example').flags.includes('unclearName'));
  assert.deepEqual(parse('thanks').names,[]);
});
for(const order of ['inp','ipn','pin','pni','nip','npi']) {
  test('independent chats with identical message IDs in order '+order,()=>{
    const db=fresh(),time=seconds()-7200;
    for(const [i,part] of [...order].entries()){
      expire(db);
      for(const chat of ['a','b']){
        const text=part==='n'?(chat==='a'?'Fiction Sample':'ሓጎስ ፈተና'):part==='p'?
          (chat==='a'?'+251900000001':'0700000002'):undefined;
        accept(db,chat,{message_id:i+1,date:time+i,text},part==='i'?{bytes:Buffer.from(chat)}:null);
      }
    }
    expire(db);
    const [a,b]=db.rows.map(summarize);
    assert.equal(a.state,'matched');assert.equal(b.state,'matched');
    assert.deepEqual(a.names,['Fiction Sample']);assert.deepEqual(b.phones,['0700000002']);
    assert.notEqual(a.chat,b.chat);
    expire(db,time+TTL);assert.equal(db.rows.length,0);
  });
}
test('duplicate images, conflicts, closed matches, edit and retention',()=>{
  const db=fresh(),date=seconds();
  const add=(mid,txt,img,scope='a')=>accept(db,scope,{message_id:mid,date,text:txt},img);
  add(1,'Fiction Sample'); add(1,'Ignored Name');add(2,'Fiction Sample');
  add(3,null,{bytes:card});add(4,null,{bytes:card});
  assert.equal(db.duplicates,3);
  add(5,'0700000002'); add(6,'0900000001');add(7,'Second Person');
  const row=db.rows[0];
  assert.deepEqual(summarize(row).flags.sort(),['names','phones']);
  assert.equal(summarize(row).state,'review');
  assert.ok(!close(db,row.id,0));assert.ok(close(db,row.id,row.version));
  add(8,null,{bytes:card},'b');
  assert.ok(summarize(db.rows[1]).flags.includes('reused'));
  invalidate(db,'a',[3],'deleted');
  assert.deepEqual(summarize(row).images,[]);
  add(9,'New Person');assert.equal(db.rows.length,3);
  expire(db,date+1801);assert.equal(summarize(db.rows[2]).state,'review');
  expire(db,date+TTL);assert.deepEqual(db.seen,{});assert.deepEqual(db.fingerprints,{});
});
test('encrypted disk checkpoint fails closed after tampering and clears expired data on restart',t=>{
  const disk=checkpoint(temp(t),token),store=createStore(disk);
  store.commit(()=>accept(store.data,'thread',{message_id:1,date:seconds(),text:'Fiction Example'}));
  const bytes=fs.readFileSync(disk.file);
  assert.ok(!bytes.includes('Fiction Example'));
  assert.equal(disk.load().rows.length,1);
  const future=Date.now()+TTL*1000;
  t.mock.method(Date,'now',()=>future);
  assert.equal(createStore(disk).data.rows.length,0);
  bytes[29]^=1;fs.writeFileSync(disk.file,bytes);
  assert.throws(()=>createStore(disk));
});
test('Windows pairing round trip with a disposable DPAPI credential',{skip:process.platform!=='win32'},t=>{
  const dir=temp(t);
  assert.throws(()=>device(dir));
  const secret=device(dir,true);
  assert.ok(secret===device(dir));
  assert.ok(!fs.readFileSync(dir+'/YOAS-Desk/unattended/device.dpapi').includes(Buffer.from(secret,'base64url')));
});
function envelope(count=0){
  return {item:{box:sha('box'),id:sha('message'),version:'b'.repeat(32),event:{mid:1,date:seconds(),
    kind:'message',scope:sha('conversation'),fields:parse('Fiction Example'),count,digest:sha(card)}}};
}
test('no ACK on damaged media, failed storage or cancelled sync',async()=>{
  const signal=new AbortController().signal;
  let acks=0;
  const call=async({op})=>{
    if(op==='next')return envelope(1);
    if(op==='chunk')return {bytes:card.toString('base64')};
    acks++;return {acked:true};
  };
  const store=createStore();
  await assert.rejects(pullOne({signal,store,call:v=>v.op==='chunk'?{bytes:'AAA='}:call(v)}),/Incomplete/);
  let diskStoreReady=false;
  const diskStore=createStore({load:fresh,save:()=>{if(diskStoreReady)throw Error('disk');}});
  diskStoreReady=true;
  await assert.rejects(pullOne({signal,store:diskStore,call,decode:async b=>b}),/Storage/);
  await assert.rejects(pullOne({signal:AbortSignal.abort(),store,call}));
  assert.equal(acks,0);
});
test('lost ACK retries across process restart without another image download',async t=>{
  const disk=checkpoint(temp(t),token);
  const signal=new AbortController().signal;
  let chunks=0,acks=0;
  const call=async({op})=>{
    if(op==='next')return envelope(1);
    if(op==='chunk'){chunks++;return {bytes:card.toString('base64')};}
    if(++acks===1)throw Error('network');
    return {acked:true};
  };
  await assert.rejects(pullOne({signal,store:createStore(disk),call,decode:async b=>b}),/network/);
  const store=createStore(disk);
  await pullOne({signal,store,call});
  assert.equal(acks,2);assert.equal(chunks,1);
  assert.equal(store.data.rows[0].parts.length,1);
});
test('fixed HTTPS endpoint and automatic recovery after a network failure',async t=>{
  let calls=0;
  const call=channel(token,async(url,options)=>{
    assert.equal(url,'https://www.tigraylottery.com/api/telegram/desktop-intake');
    assert.equal(options.redirect,'error');
    assert.ok(settings(env).authorize(options.headers.Authorization));
    if(++calls===1)throw Error('offline');
    return Response.json({item:null});
  });
  const store=createStore(),sync=controller({store,call});
  t.after(sync.shutdown);
  sync.set(true);await wait(25);assert.equal(store.status,'retry');
  for(let i=0;store.status==='retry'&&i<80;i++)await wait(25);
  assert.equal(store.status,'connected');
  sync.set(false);assert.equal(store.status,'stopped');
});
