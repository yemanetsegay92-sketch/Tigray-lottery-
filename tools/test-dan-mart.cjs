'use strict';
process.env.DM4_CBE_ACCOUNT='1000000018013'; // synthetic, never inherit an installed receiver
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ID,SIZE,key,deviceActor,spec,sha}=require('../lib/dan-mart/policy.cjs');
const {choose}=require('../lib/dan-mart/draw.cjs');
const {part}=require('../lib/dan-mart/intake.cjs');
const {plan}=require('./dan-mart/prepare.cjs');
const {sign,outbox,receiver,telegram,keys}=require('./dan-mart/relay.cjs');
const {checkpoint}=require('./yoas-desktop/app/store.cjs');
const {telegramEnv}=require('../lib/dan-mart/telegram.cjs');
const pairs=Array.from({length:5},()=>crypto.generateKeyPairSync('ed25519'));
const input={administrator:'staff9',employees:Array.from({length:8},(_,i)=>'staff'+i),
 devices:pairs.map(({publicKey},i)=>({id:'pc'+(i+1),publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64'),
   routes:i===0?{telegram:key(1),whatsapp:key(2),imo:key(3)}:i===1?{collector:key(4)}:{},
   extensions:{whatsapp:'a'.repeat(32),imo:'a'.repeat(32),collector:'b'.repeat(32)}}))};
test('installation produces five disabled stations, exactly nine seats, private controls and no activation',()=>{
 const installation=plan(input),c=installation.records['dm4Control/'+ID];
 assert.equal(c.active,false);assert.equal(c.verifiedAtMs,null);
 assert.ok(installation.stations.every(s=>s.authorized===false));
 assert.deepEqual(installation.records['lotteries/'+ID],spec());
 assert.throws(()=>plan({...input,employees:[...input.employees,'extra']}));
 assert.throws(()=>plan({...input,administrator:input.employees[3]}));
 assert.throws(()=>plan({...input,devices:input.devices.slice(0,4)}));
 assert.throws(()=>plan({...input,devices:[input.devices[0],...input.devices.slice(0,4)]}));
});
test('complete 100,000-position draw is a permutation, including endpoints and exhaustion',async()=>{
 const slots=new Map(),used=new Set(),db={collection:()=>({doc:id=>id})};
 const tx={get:id=>({data:()=>slots.get(id)}),set:(k,v)=>slots.set(k,v),delete:k=>slots.delete(k)};
 for(let i=1;i<=SIZE;i++){
   const draw=await choose(tx,db,{nextTicketNumber:i});
   assert.ok(draw.number>0&&draw.number<=SIZE&&!used.has(draw.number));
   draw.apply();used.add(draw.number);
 }
 assert.equal(used.size,SIZE);assert.ok(used.has(1)&&used.has(100000));assert.equal(slots.size,0);
 await assert.rejects(choose(tx,db,{nextTicketNumber:SIZE+1}),/inventory/);
});
test('station pairing, origin, signed event and channel binding. Broken disk prevents Telegram ACK',async()=>{
 const station=input.devices[0],c=plan(input).records['dm4Control/'+ID];c.devices[0].enabled=true;
 const origin='chrome-extension://'+station.extensions.imo;
 const meta={channel:'imo',instance:'demo',binding:'abc'};
 const codes={imo:'test'},events=[];
 const accept=receiver(station,{enqueue:(ch,p)=>events.push({ch,p})},codes);
 const bind={...meta,op:'bind',code:'test'};
 assert.throws(()=>accept('https://example.invalid',bind));
 const {token}=accept(origin,bind);assert.throws(()=>accept(origin,bind));
 const m={...meta,op:'event',token,route:key(5),part:{id:key(6),sentMs:Date.now(),text:'Demo Guest',stable:false}};
 assert.throws(()=>accept(origin,{...m,channel:'whatsapp'}));
 accept(origin,m);assert.equal(events.at(-1).p.stable,false);
 const packet=sign(pairs[0],station.id,{channel:'imo',account:station.routes.imo,...events.at(-1).p});
 assert.equal(deviceActor(c,packet).channel,'imo');
 assert.throws(()=>deviceActor(c,{...packet,payload:{...packet.payload,text:'Changed'}}));
 let ack=false;
 const photo=Buffer.from('fictional proof');
 const call=async p=>{
  assert.equal(p.scope,ID);
  if(p.op==='next')return {item:{event:{kind:'message',scope:key(1),mid:12,date:1700000000,count:1,digest:sha(photo)}}};
  if(p.op==='chunk')return {bytes:photo.toString('base64')};
  ack=true;return {acked:true};
 };
 await assert.rejects(telegram(call,{enqueue(){throw Error('disk error');}}));
 assert.equal(ack,false);
 await telegram(call,{enqueue(ch,p){assert.equal(ch,'telegram');assert.equal(p.bytes,photo.toString('base64'));}});
 assert.equal(ack,true);
});
test('interrupted signed relay resumes encrypted outbox, preserves identity, and refuses changed account',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-queue-'));
 try{
  const seed=crypto.randomBytes(32).toString('base64url'),station=input.devices[0];
  const first=outbox(checkpoint(folder,seed),station,pairs[0],async()=>{throw Error('offline');});
  first.enqueue('telegram',{message:'fictional-123',op:'message',text:'Demo Guest'});
  await assert.rejects(first.flush());
  const disk=checkpoint(folder,seed);
  assert.equal(fs.readFileSync(disk.file).includes('Demo Guest'),false);
  await assert.rejects(outbox(disk,{...station,routes:{telegram:key(0)}},pairs[0],async()=>{}).flush());
  const replay=[];
  const second=outbox(disk,station,pairs[0],async packet=>replay.push(packet.payload.message));
  await second.flush();assert.deepEqual(replay,['fictional-123']);assert.equal(second.count(),0);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
test('startup opt-in, repeat and rollback use a disposable folder and require a configured PC',()=>{
 const {configure}=require('./dan-mart/startup.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-startup-'));
 try{
   fs.writeFileSync(path.join(root,'Start.cmd'),'@echo off');
   const profile=path.join(root,'station.json');
   const run=mode=>configure(mode,root,root,profile);
   fs.writeFileSync(profile,JSON.stringify({id:'pc1',lotteryId:ID,authorized:false}));
   assert.throws(()=>run('Enable'));
   fs.writeFileSync(profile,JSON.stringify({id:'pc1',lotteryId:ID,authorized:true}));
   run('Enable');run('Enable');assert.match(run('Check'),/enabled/);
   run('Disable');assert.match(run('Check'),/disabled/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Windows per-user DPAPI key survives re-opening the test station',{skip:process.platform!=='win32'},()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-dpapi-'));
 try{
   const a=keys(root,true),b=keys(root,false);
   assert.equal(a.publicKey,b.publicKey);
   assert.equal(fs.readFileSync(path.join(root,'station.sealed')).includes(a.privateKey.export({type:'pkcs8',format:'der'})),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('no shared Telegram pairing key, legacy chat, or cross-lottery delivery',()=>{
 const env={VERCEL_ENV:'production',DM4_TELEGRAM_ENABLED:'true',DAN_MART_ROUND_4_LIVE:'true',
   DM4_TELEGRAM_OWNER_ID:'101',DM4_TELEGRAM_CHAT_IDS:'202',TELEGRAM_ADMIN_WEBHOOK_SECRET:'test',
   DM4_TELEGRAM_QUEUE_KEY_HEX:key('queue'),DM4_TELEGRAM_DEVICE_SHA256:key('device')};
 assert.equal(telegramEnv({}),null);assert.equal(telegramEnv(env).YOAS_TEST_CHAT_IDS,'202');
 assert.throws(()=>telegramEnv({...env,YOAS_TEST_CHAT_IDS:'202'}));
 assert.throws(()=>telegramEnv({...env,YOAS_QUEUE_KEY_HEX:key('queue')}));
 assert.throws(()=>telegramEnv({...env,YOAS_DEVICE_SHA256:key('device')}));
});
test('fictional PNG goes through actual local OCR and extracts a single FT and 2500 ETB',async()=>{
 const svg='<svg width="1300" height="420"><rect width="100%" height="100%" fill="white"/>'+
  '<g font-family="DejaVu Sans" font-size="48" fill="black"><text x="42" y="90">FICTIONAL TEST ONLY</text>'+
  '<text x="42" y="190">Reference FT26316BDP1Q</text><text x="42" y="290">Amount: ETB 2500.00</text></g></svg>';
 const png=await require('sharp')(Buffer.from(svg)).png().toBuffer();
 const row=await part({uid:'staff1'},{bytes:png.toString('base64')},{env:{LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true'},
  store:async(bytes,info)=>assert.equal(info.digest,sha(bytes))});
 assert.equal(row.image.reference,'FT26316BDP1Q');assert.equal(row.image.cents,250000);
 assert.deepEqual(row.flags,[]);
});
