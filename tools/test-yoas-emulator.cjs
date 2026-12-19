'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const fs=require('node:fs');
const {setTimeout:wait}=require('node:timers/promises');
const {env,token,card,message,temp}=require('../tests/yoas/fixtures.cjs');
const {settings,seconds,TTL,sha}=require('../lib/yoas/settings.cjs');
const {checkpoint,createStore}=require('./yoas-desktop/app/store.cjs');
const {controller,channel,pullOne}=require('./yoas-desktop/app/sync.cjs');
const {makeServer}=require('./yoas-desktop/app/server.cjs');
const {dimensions}=require('./yoas-desktop/app/image.cjs');
process.env.METADATA_SERVER_DETECTION='none';
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');

const projectId='demo-yoas-intake';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||process.env.GCLOUD_PROJECT!==projectId)
  throw Error('Only the local demo-yoas-intake Firestore emulator is allowed.');
// Pin client rules tests to the explicitly guarded Firestore endpoint.
delete process.env.FIREBASE_EMULATOR_HUB;
Object.assign(process.env,env,{TELEGRAM_ADMIN_BOT_TOKEN:'fixture'});
const app=initializeApp({projectId});
const db=getFirestore(app);
const webhook=require('../api/telegram/admin-webhook');
const desktop=require('../api/telegram/admin-status');
const route=require('../vercel.json').rewrites.find(r=>r.source==='/api/telegram/desktop-intake');
const mapped=new URL(route.destination,'http://localhost');
assert.equal(mapped.pathname,'/api/telegram/admin-status');
const cfg=settings(env);
const mailbox=chat=>db.collection('yoasDesktopMailboxes').doc(cfg.chats.get(chat)).collection('yoasDesktopEvents');
const http=global.fetch;
const one=Buffer.concat([card,Buffer.alloc(550000)]);
let two,url,unavailable=false,downloads=0,unexpected=0;
const fixtureMedia={a:one};
const fakeTelegram=async(endpoint,options)=>{
  if(String(endpoint).startsWith('http://127.0.0.1:8080/'))return http(endpoint,options);
  const body=options.body&&JSON.parse(options.body);
  const ok=result=>Response.json({ok:true,result});
  if(endpoint==='https://api.telegram.org/botfixture/getBusinessConnection'){
    if(unavailable)return new Response('',{status:503});
    return ok({id:body.business_connection_id,is_enabled:true,user:{id:101}});
  }
  if(endpoint==='https://api.telegram.org/botfixture/getFile'&&fixtureMedia[body.file_id]){
    return ok({file_path:'photos/'+body.file_id+'.png',file_size:fixtureMedia[body.file_id].length});
  }
  for(const [id,bytes] of Object.entries(fixtureMedia)){
    if(endpoint==='https://api.telegram.org/file/botfixture/photos/'+id+'.png'){
      downloads++;return new Response(bytes);
    }
  }
  unexpected++;
  throw Error('Unexpected Telegram method or network call');
};
const gateway=createServer(async(req,res)=>{
  res.status=code=>{res.statusCode=code;return res;};
  res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
  let text='';
  for await(const chunk of req)text+=chunk;
  req.body=JSON.parse(text||'{}');
  if(req.url==='/desktop')req.query=Object.fromEntries(mapped.searchParams);
  await (req.url==='/webhook'?webhook:desktop)(req,res);
});
const post=(path,body,headers={})=>http(url+path,{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)
});
const send=async(data,status=200)=>{
  const res=await post('/webhook',data,{'x-telegram-bot-api-secret-token':env.TELEGRAM_ADMIN_WEBHOOK_SECRET});
  assert.equal(res.status,status);
  assert.deepEqual(await res.json(),{ok:status===200});
};
const incoming=(chat,id,text,date)=>send({business_message:message(chat,id,text,date)});
const photo=file_id=>({photo:[{width:1,height:1,file_id:'bad'},{width:560,height:640,file_id,file_unique_id:file_id}]});
const call=channel(token,(_endpoint,options)=>http(url+'/desktop',options));
const signal=new AbortController().signal;
const next=async()=>(await call({op:'next'},signal)).item;
const control=(action,item,extra={})=>call({op:action,box:item.box,id:item.id,version:item.version,...extra},signal);
async function until(fn){
  const end=Date.now()+20000;
  while(Date.now()<end){if(await fn())return;await wait(50);}
  assert.fail('Timed out waiting for unattended sync');
}
before(async()=>{
  global.fetch=fakeTelegram;
  two=await require('sharp')(card).resize(280).png().toBuffer();
  fixtureMedia.b=two;
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  url='http://127.0.0.1:'+gateway.address().port;
});
after(async()=>{
  global.fetch=http;
  gateway.close();gateway.closeAllConnections();
  await deleteApp(app);
  assert.equal(unexpected,0,'No outbound writes, bot replies or other network calls allowed');
});

test('both HTTP boundaries reject unauthorized traffic and do not leak data',async()=>{
  const body={business_message:message(202,1,'Fiction Sample')};
  assert.equal((await post('/webhook',body)).status,403);
  assert.equal((await post('/admin-status',{})).status,405);
  assert.equal((await http(url+'/admin-status')).status,401);
  const auth={authorization:'Bearer '+token};
  for(const headers of [{},{authorization:'Bearer wrong'},{...auth,origin:'https://example.invalid'}]){
    const res=await post('/desktop',{op:'next'},headers);
    assert.equal(res.status,401);assert.deepEqual(await res.json(),{ok:false});
  }
  assert.equal((await post('/desktop',{op:'other'},auth)).status,400);
  assert.equal((await post('/desktop',{op:'ack',box:sha('unknown'),id:sha('a'),version:'1'.repeat(32)},auth)).status,400);
  process.env.YOAS_INTAKE_ENABLED='false';
  try{assert.equal((await post('/desktop',{op:'next'},auth)).status,404);}
  finally{process.env.YOAS_INTAKE_ENABLED='true';}
  await incoming(404,1,photo('a'));await incoming(202,2,'/demo');
  await incoming(202,3,photo('a'),seconds()-TTL);
  unavailable=true;
  try{await send(body,503);}finally{unavailable=false;}
  assert.equal(downloads,0);assert.equal(await next(),null);
});

test('Firestore client rules prevent direct reads and writes to both collections',async t=>{
  const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
  const {doc,getDoc,setDoc,setLogLevel}=require('firebase/firestore');
  const local=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8080}});
  t.after(()=>local.cleanup());
  setLogLevel('silent');
  const event=mailbox(202).doc(sha('protected')).path;
  for(const context of [local.unauthenticatedContext(),local.authenticatedContext('fictional')]){
    const client=context.firestore();
    for(const path of [event,event+'/yoasDesktopChunks/0','yoasPurchaseGates/fake',
      'yoasPendingProofs/fake','yoasPurchaseLedger/fake/yoasDesktopEvents/fake']){
      await assertFails(getDoc(doc(client,path)));
      await assertFails(setDoc(doc(client,path),{sort:'fake'}));
    }
  }
});

test('headless delivery, two offline conversations, replays, live arrival, stop, restart and withdrawals',async t=>{
  const date=seconds()-4000;
  await Promise.all([
    incoming(202,10,photo('a'),date),incoming(202,10,photo('a'),date),
    incoming(303,10,'ቁጽሪ ስልኪ 0700000002',date),incoming(303,11,'ስመይ ሓጎስ ፈተና',date+1),
    incoming(202,11,'Fiction Sample',date+1),incoming(202,12,'+251 900 000 001',date+2),
    incoming(303,12,{document:{file_id:'b',file_unique_id:'b',mime_type:'image/png'}},date+2)
  ]);
  const queued=await mailbox(202).get();
  assert.equal(queued.size,3);
  for(const row of queued.docs){
    assert.match(row.id,/^[0-9a-f]{64}$/);
    assert.ok(!row.data().blob.includes('Fiction Sample')&&!row.data().blob.includes('0900000001'));
    assert.equal(row.data().expiresAt.toMillis(),(Number(row.data().sort.split('-')[0])+TTL)*1000);
  }
  const chunks=await db.collectionGroup('yoasDesktopChunks').get();
  assert.equal(chunks.size,3);
  for(const chunk of chunks.docs)assert.ok(!chunk.data().data.includes(card.subarray(0,12)));
  const first=await next();
  process.env.YOAS_TEST_CHAT_IDS=first.box===cfg.chats.get(202)?'303':'202';
  try{
    assert.notEqual((await next()).box,first.box);
    await assert.rejects(control('ack',first),{status:400});
  }finally{process.env.YOAS_TEST_CHAT_IDS=env.YOAS_TEST_CHAT_IDS;}

  const disk=checkpoint(temp(t),token);
  let store,sync,server,base,key;
  async function boot(){
    store=createStore(disk);
    sync=controller({call,store,interval:150,decode:process.platform==='win32'?undefined:async b=>b});
    server=makeServer(store,sync);
    const privateUrl=new URL(await server.start());
    base=privateUrl.origin;key=privateUrl.hash.slice(1);
    sync.set(store.data.running);
  }
  function shutdown(){sync.shutdown();server.stop();}
  const state=async()=> (await http(base+'/state',{headers:{'x-desk':key}})).json();
  const toggle=async running=>{
    const res=await http(base+'/sync',{method:'POST',headers:{origin:base,'x-desk':key,
      'content-type':'application/json'},body:JSON.stringify({running})});
    assert.equal(res.status,200);
  };
  await boot();t.after(shutdown);
  // No browser or clipboard is involved. Do not even query the dashboard until the worker has finished.
  await until(()=>store.status==='connected'&&store.data.rows.length===2);
  assert.equal((await http(base+'/state')).status,403);
  assert.equal((await http(base+'/state',{headers:{'x-desk':key,origin:'https://example.invalid'}})).status,403);
  const snapshot=await state();
  assert.ok(snapshot.lastSync&&snapshot.running);
  assert.equal(snapshot.rows.length,2);
  for(const row of snapshot.rows){
    assert.equal(row.state,'matched');
    assert.equal(row.images.length,1);
    assert.deepEqual(row.phones,[row.names[0]==='Fiction Sample'?'0900000001':'0700000002']);
    const img=await http(base+'/image/'+row.images[0],{headers:{'x-desk':key}});
    const data=Buffer.from(await img.arrayBuffer());
    assert.ok(dimensions(data));
    if(process.platform==='win32')assert.ok(data.length<500000);
  }
  assert.deepEqual(snapshot.rows.flatMap(r=>r.names).sort(),['Fiction Sample','ሓጎስ ፈተና']);
  assert.ok(!fs.readFileSync(disk.file).includes('Fiction Sample'));
  assert.equal(await next(),null);
  assert.equal((await db.collectionGroup('yoasDesktopChunks').get()).size,0);
  for(const doc of (await mailbox(202).get()).docs)assert.deepEqual(Object.keys(doc.data()).sort(),['count','expiresAt','withdrawn']);
  if(process.env.YOAS_UI_TEST==='1'){
    await require('../tests/yoas/dashboard.cjs').verify(base+'/#'+key);
    await until(()=>store.status==='connected');
  }
  const previous=downloads;
  await incoming(202,10,photo('a'),date);
  assert.equal(downloads,previous);
  assert.equal(await next(),null);

  // New messages arrive while running, without a start command or a browser open.
  await incoming(202,20,'River Example');
  await incoming(202,21,'River Example');
  await until(()=>store.data.duplicates===1&&store.status==='connected');
  assert.equal((await state()).rows.length,3);
  await toggle(false);assert.equal((await state()).status,'stopped');
  await incoming(202,22,'0900000003');
  shutdown();await boot();
  assert.equal((await state()).running,false);
  assert.equal((await next()).event.mid,22);
  await toggle(true);
  await until(()=>store.status==='connected'&&store.data.rows[2].parts.length===2);
  assert.deepEqual((await state()).rows[0].phones,['0900000003']);
  await send({edited_business_message:message(202,22,'0900000004')});
  await send({deleted_business_messages:{business_connection_id:'fixture',chat:{id:303,type:'private'},message_ids:[12]}});
  await until(async()=>store.status==='connected'&&!(await next()));
  const edited=(await state()).rows;
  assert.deepEqual(edited[0].phones,[]);assert.ok(edited[0].flags.includes('edited'));
  const withdrawn=edited.find(r=>r.names.includes('ሓጎስ ፈተና'));
  assert.equal(withdrawn.state,'review');assert.equal(withdrawn.images.length,0);
  assert.equal(edited.find(r=>r.names.includes('Fiction Sample')).images.length,1);
  shutdown();await incoming(303,30,'After Restart');
  await boot();await until(()=>store.status==='connected'&&store.data.rows.length===4);
  assert.equal((await state()).rows[0].names[0],'After Restart');
});
test('tampered ciphertext never reaches the desktop and cannot be silently acknowledged',async()=>{
  await incoming(202,47,photo('b'));
  const item=await next();
  const ref=mailbox(202).doc(item.id);
  const chunk=ref.collection('yoasDesktopChunks').doc('0');
  const original=(await chunk.get()).data().data;
  const corrupt=Buffer.from(original);
  corrupt[32]^=1;
  await chunk.update({data:corrupt});
  await assert.rejects(pullOne({signal,store:createStore(),call}),{status:503});
  assert.equal((await next()).id,item.id);
  await chunk.update({data:original});
  await control('ack',item);
});

test('withdrawal wins against a stale ACK and late delivery',async()=>{
  await incoming(202,50,photo('a'));
  const old=await next();
  await send({edited_business_message:message(202,50,'Name Changed')});
  assert.deepEqual(await control('ack',old),{stale:true});
  assert.deepEqual(await control('chunk',old,{index:0}),{stale:true});
  const current=await next();
  assert.equal(current.event.kind,'edited');
  assert.equal((await db.collectionGroup('yoasDesktopChunks').get()).size,0);
  await control('ack',current);
  await incoming(202,50,photo('a'));assert.equal(await next(),null);
});
if(process.env.YOAS_RECORD==='1'){
  test('film the dashboard receiving only HTTP fixtures, with no clicks or commands',async t=>{
    const store=createStore(checkpoint(temp(t),token));
    const sync=controller({call,store,interval:200,decode:process.platform==='win32'?undefined:async b=>b});
    const server=makeServer(store,sync);
    const link=await server.start();
    t.after(()=>{sync.shutdown();server.stop();});
    sync.set(true);
    const fixtures={
      name:[303,80,'ስመይ ሓጎስ ፈተና'],photo:[303,81,photo('a')],number:[303,82,'0700000002'],
      secondNumber:[202,80,'+251 900 000 001'],secondName:[202,81,'Fiction Sample'],
      secondPhoto:[202,82,photo('b')],repeat:[202,83,'Fiction Sample']
    };
    await require('../tests/yoas/dashboard.cjs').record(link,kind=>incoming(...fixtures[kind]));
  });
}

test('server time enforces 24 hours even when the emulator never runs TTL',async()=>{
  const deadline=seconds()+5;
  await incoming(202,60,'Expiring Fixture',deadline-TTL);
  const item=await next();
  assert.equal(item.event.mid,60);
  await wait(Math.max(0,deadline*1000-Date.now()+50));
  assert.equal(await next(),null);
  assert.deepEqual(await control('ack',item),{stale:true});
  assert.equal((await mailbox(202).doc(item.id).get()).exists,false);
});
test('permanent path works after the December demo deadline',async t=>{
  // Move the old cut-off into the past without skewing gRPC's own clock.
  const parse=Date.parse;
  t.mock.method(Date,'parse',value=>value==='2026-12-20T00:00:00+03:00'?0:parse(value));
  process.env.TELEGRAM_CHAT_DEMO_ENABLED='true';
  t.after(()=>{process.env.TELEGRAM_CHAT_DEMO_ENABLED='false';});
  await incoming(303,70,'Later Example');
  const store=createStore();
  await pullOne({signal,store,call});
  assert.equal(store.data.rows[0].parts[0].names[0],'Later Example');
  assert.equal(await next(),null);
});

test('isolated test 222 submission bridge',async t=>{
  process.env.YOAS_BRIDGE_LAB='true';
  t.after(()=>{delete process.env.YOAS_BRIDGE_LAB;});
  await require('../tests/yoas/bridge-cases.cjs').run(t,{db,http,call,incoming,fixtureMedia,until,send,next});
});
