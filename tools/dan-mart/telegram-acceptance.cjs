'use strict';
const assert=require('node:assert/strict');
const {ID,key,ACCOUNT,sha}=require('../../lib/dan-mart/policy.cjs');
const {receive,telegramEnv}=require('../../lib/dan-mart/telegram.cjs');
const {settings}=require('../../lib/yoas/settings.cjs');
const {queue}=require('../../lib/yoas/queue.cjs');
const {paymentClaimRef}=require('../../lib/payment-claims');
const {order}=require('../../lib/dan-mart/service.cjs');
const {dispatch}=require('../../lib/dan-mart/api.cjs');
const {telegram,sign}=require('./relay.cjs');
const {deviceActor}=require('../../lib/dan-mart/policy.cjs');
const {exercise}=require('./collector-browser.cjs');
const {pdf}=require('../../tests/yoas/bridge-cases.cjs');
module.exports=async({db,env,keys,cfg,deps,collectorPath})=>{
 assert.equal(process.env.GCLOUD_PROJECT,'demo-dan-mart');
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
 assert.equal(ACCOUNT.number,'1000000018013');
 const connection='demo-fixture-connection',now=Math.floor(Date.now()/1000)-60;
 const config={...env,DM4_TELEGRAM_MODE:'account',DM4_TELEGRAM_ENABLED:'true',DM4_TELEGRAM_OWNER_ID:'800',
  DM4_TELEGRAM_CONNECTION_SHA256:sha(connection),DM4_TELEGRAM_QUEUE_KEY_HEX:key('account-queue'),
  DM4_TELEGRAM_DEVICE_SHA256:key('dm-device'),TELEGRAM_ADMIN_WEBHOOK_SECRET:'synthetic',YOAS_OWNER_ID:'801'};
 const env2=telegramEnv(config);
 const credentials=settings(env2,{accountMailbox:true});
 const q=queue(db,credentials);
 assert.equal(credentials.chats.size,1);
 assert.throws(()=>telegramEnv({...config,YOAS_OWNER_ID:'800'}));
 assert.throws(()=>telegramEnv({...config,DM4_TELEGRAM_CONNECTION_SHA256:undefined}));
 const ft='FT6666666601',backup='FT6666666602';
 let owner=800,enabled=true;
 const source={adminDb:()=>db,api:{connection:async id=>({id,is_enabled:enabled,user:{id:owner}}),
    download:async file=>pdf(file.file_id,2500)}};
 const inbox=(id,mid,body)=>receive({business_message:{business_connection_id:connection,chat:{type:'private',id},
   from:{id,is_bot:false},message_id:mid,date:now+mid,...body}},source,config);
 const details={text:'Demo Guest, 0700000000'};
 owner=900;await inbox(500,1,details);
 owner=800;enabled=false;await inbox(501,1,details);enabled=true;
 assert.equal(await inbox(502,1,{...details,business_connection_id:'not-authorized'}),false);
 await inbox(503,1,{...details,from:{id:502,is_bot:false}});
 await inbox(504,1,{...details,from:{id:504,is_bot:true}});
 await inbox(505,1,{...details,chat:{id:505,type:'group'}});
 await inbox(800,1,details);
 assert.equal((await q.handle({op:'next'})).item,null);
 const send=async(i,p)=>{
   const d=cfg.devices[i],channel=Object.keys(d.routes)[0];
   const packet=sign(keys[i],d.id,{...p,channel,account:d.routes[channel]});
   return dispatch(db,deviceActor(cfg,packet),packet.payload,deps);
 };
 const events=await exercise(collectorPath,ft,ACCOUNT.number);
 for(const event of events)await send(0,event);
 assert.ok((await dispatch(db,{uid:cfg.administrator},{op:'list'},deps)).gaps.some(g=>g.problem==='v2_pending'));
 const receipt=f=>({document:{file_id:f,mime_type:'application/pdf'}});
 // A single paired account, new senders and overlapping native IDs.
 for(let i=0;i<12;i++)await inbox(1000+i,1,{text:'Name: Demo Guest'});
 await inbox(2001,1,receipt(ft));
 await inbox(2002,1,{text:'ስመይ ሓጎስ ፈተና'});
 await inbox(2001,2,{text:'Demo Guest'});
 await inbox(2002,2,{text:'0700000002'});
 await inbox(2001,3,{text:'0700000000'});
 await inbox(2002,3,receipt(backup));
 await inbox(2001,1,receipt(ft));
 const payloads=[];
 while(await telegram(x=>q.handle(x),{enqueue(ch,p){assert.equal(ch,'telegram');payloads.push(p);}})){
   assert.ok(payloads.length<=18);
 }
 assert.equal(payloads.length,18);
 assert.equal(new Set(payloads.map(p=>p.route)).size,14);
 let checks=0;
 const original=deps.verify;
 deps.verify=async input=>{
  assert.equal(input.accountNumber,ACCOUNT.number);assert.equal(input.expectedAmount,2500);
  assert.equal(input.receiptFile.buffer.toString().includes(backup),true);checks++;
  return {verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',currency:'ETB',
   status:'completed',amount:2500,receiverName:ACCOUNT.holderName,reportedTransactionNumber:backup,
   transactionDate:new Date(Date.now()-9000).toISOString(),providerDuplicate:false,providerCbeAccountCheck:true,
   strictReceiverMatchRequested:true,providerReceiverCheck:'match',providerCheckStatus:'pass',
   providerAmountCheck:'match',receiverAccountStatus:'exact_match'};
 };
 try{
  const before=(await db.collection('dm4Tickets').get()).size;
  for(const p of payloads)await send(1,p);
  for(const p of payloads.slice(-6))await send(1,p);
  for(const e of events.filter(e=>e.state==='completed'))await send(0,e);
  assert.equal(checks,1);
  const tickets=new Set();
  for(const [reference,phone,method] of [[ft,'0700000000','sms'],[backup,'0700000002','checket']]){
    const claim=(await paymentClaimRef(db,reference).get()).data();
    assert.equal(claim.lotteryId,ID);
    const row=(await order(db,claim.requestId).get()).data();
    assert.equal(row.phones[0],phone);assert.equal(row.method,method);assert.match(row.ticket,/^\d{6}$/);
    tickets.add(row.ticket);
  }
  assert.equal(tickets.size,2);
  const duplicate=await send(2,{op:'message',route:key('wa-new'),message:'wa-1',sentMs:Date.now(),
    bytes:pdf(ft,2500).toString('base64'),text:'Demo Guest, 0700000000',stable:true});
  assert.equal(duplicate.state,'review');
  assert.equal((await db.collection('dm4Tickets').get()).size,before+2);
 }finally{deps.verify=original;}
};
