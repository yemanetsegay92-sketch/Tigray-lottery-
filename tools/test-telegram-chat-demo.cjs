const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const records = new Map(), sent = [];
let allowed;
const lib = require.resolve('../api/telegram/_lib');
require.cache[lib] = {loaded:true,exports:{
  adminDb:()=>({
    collection(name){assert.equal(name,'telegramChatDemo');return {doc:key=>key}},
    runTransaction:async fn=>fn({get:async key=>({data:()=>records.get(key)}),set:(key,val)=>records.set(key,val)})
  }),
  adminTelegram:async(method,body)=>{
    if(method==='getBusinessConnection') return {id:body.business_connection_id,is_enabled:true,rights:{can_reply:allowed},user:{id:987}};
    assert.equal(method,'sendMessage');
    sent.push(body);
  }
}};
const handler = require('../api/telegram/admin-webhook');
const start = Date.parse('2026-12-19T09:00:00+03:00');
let now;
beforeEach(t=>{
  records.clear();sent.length=0;allowed=true;now=start;
  t.mock.method(Date,'now',()=>now);
  process.env.TELEGRAM_ADMIN_WEBHOOK_SECRET='fake';
  process.env.VERCEL_ENV='production';
  delete process.env.TELEGRAM_CHAT_DEMO_ENABLED;
});
const picture={photo:[{file_id:'sample-id'}]}, info={text:'Demo Guest 0900000000'};
async function post(id,part={},chat=5,connection='A',secret='fake'){
  const req={method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:{business_message:{
    date:Math.floor(now/1000),business_connection_id:connection,message_id:id,from:{id:chat},chat:{type:'private',id:chat},...part
  }}};
  return handler(req,{status(code){return {json:()=>code}}});
}
const begin=()=>post(1,{text:'/demo'});
test('photo then details, replay suppression and no raw data',async()=>{
  await begin();await post(2,picture);await post(2,picture);await post(3,info);await post(3,info);
  assert.equal(sent.length,3);assert.match(sent[2].text,/No ticket issued/);
  assert.equal(sent[2].business_connection_id,'A');assert.equal(sent[2].chat_id,5);
  assert.doesNotMatch(JSON.stringify([...records]),/sample-id|Demo Guest|0900000000/);
});
test('Tigrinya first and alternate international phone',async()=>{
  await begin();await post(2,{text:'ገብረ ካሳ\n+251700000000'});await post(3,picture);
  assert.match(sent.at(-1).text,/matched/);
});
test('caption',async()=>{
  await begin();await post(2,{...picture,caption:info.text});assert.match(sent.at(-1).text,/matched/);
});
test('unprompted and other chats and connections ignored',async()=>{
  await post(1,picture);await begin();await post(2,picture);await post(3,info,6);await post(4,info,5,'B');
  assert.equal(sent.length,2);assert.equal(records.size,1);
});
test('multiple photos close the session',async()=>{
  await begin();await post(2,picture);await post(3,picture);await post(4,info);
  assert.match(sent.at(-1).text,/Multiple/);
});
test('cancel and session expiry',async()=>{
  await begin();await post(2,{text:'/cancel'});await post(3,info);assert.equal(sent.length,2);
  await post(4,{text:'/demo'});now+=301000;await post(5,picture);assert.equal(sent.length,3);
});
test('requires webhook authentication',async()=>{
  assert.equal(await post(1,{text:'/demo'},5,'A','bad'),403);
  delete process.env.TELEGRAM_ADMIN_WEBHOOK_SECRET;assert.equal(await begin(),403);assert.equal(records.size,0);
});
test('preview, switch and deadline',async()=>{
  process.env.VERCEL_ENV='preview';await begin();process.env.VERCEL_ENV='production';
  process.env.TELEGRAM_CHAT_DEMO_ENABLED='false';await begin();delete process.env.TELEGRAM_CHAT_DEMO_ENABLED;
  now=Date.parse('2026-12-19T21:00:00Z');await begin();assert.equal(records.size,0);
});
test('missing rights, outgoing and bot messages',async()=>{
  allowed=false;await begin();allowed=true;
  await post(2,{...picture,from:{id:987}});await post(3,{...picture,sender_business_bot:{id:42}});
  assert.equal(sent.length,0);
});
