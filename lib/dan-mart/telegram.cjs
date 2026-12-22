'use strict';
const {settings,sha}=require('../yoas/settings.cjs');
const {ID,insist}=require('./policy.cjs');

// Distinct routing, queue encryption and paired reader. Never consume the
// original device's Test 222 or clipboard messages from this workstation.
function telegramEnv(env=process.env,probe=false){
  if(!probe&&(env.DAN_MART_ROUND_4_LIVE!=='true'||env.DM4_TELEGRAM_ENABLED!=='true'))return null;
  const dedicated={VERCEL_ENV:env.VERCEL_ENV,YOAS_INTAKE_ENABLED:'true',
    TELEGRAM_ADMIN_WEBHOOK_SECRET:env.TELEGRAM_ADMIN_WEBHOOK_SECRET,
    YOAS_OWNER_ID:env.DM4_TELEGRAM_OWNER_ID,YOAS_TEST_CHAT_IDS:env.DM4_TELEGRAM_CHAT_IDS,
    YOAS_QUEUE_KEY_HEX:env.DM4_TELEGRAM_QUEUE_KEY_HEX,YOAS_DEVICE_SHA256:env.DM4_TELEGRAM_DEVICE_SHA256};
  const original=new Set((env.YOAS_TEST_CHAT_IDS||'').split(',').map(x=>x.trim()));
  const accountMailbox=env.DM4_TELEGRAM_MODE==='account';
  if(accountMailbox){
    insist(/^[a-f0-9]{64}$/.test(env.DM4_TELEGRAM_CONNECTION_SHA256)&&
      dedicated.YOAS_OWNER_ID!==env.YOAS_OWNER_ID && !env.DM4_TELEGRAM_CHAT_IDS,
      'dedicated_connection_required',503);
    dedicated.DM4_CONNECTION_PIN=env.DM4_TELEGRAM_CONNECTION_SHA256;
  }
  insist(dedicated.YOAS_QUEUE_KEY_HEX!==env.YOAS_QUEUE_KEY_HEX &&
    dedicated.YOAS_DEVICE_SHA256!==env.YOAS_DEVICE_SHA256 &&
    (accountMailbox||!String(dedicated.YOAS_TEST_CHAT_IDS).split(',').some(x=>original.has(x.trim()))) &&
    settings(dedicated,{accountMailbox}),'telegram_isolation',503);
  return dedicated;
}
// A manager-confirmed route may supply the public binding only. The queue
// encryption key and release switches remain under the deployment owner's control.
function routeEnv(env,route){
 if(env.DM4_MANAGED_ROUTING!=='true')return env;
 insist(route?.confirmed&&route.owner&&route.pin&&route.digest&&!env.DM4_TELEGRAM_OWNER_ID&&
   !env.DM4_TELEGRAM_CONNECTION_SHA256&&!env.DM4_TELEGRAM_DEVICE_SHA256,'route_unavailable',423);
 return {...env,DM4_TELEGRAM_MODE:'account',DM4_TELEGRAM_OWNER_ID:route.owner,
   DM4_TELEGRAM_CONNECTION_SHA256:route.pin,DM4_TELEGRAM_DEVICE_SHA256:route.digest};
}
async function resolve(db,env=process.env){
 if(env.DM4_MANAGED_ROUTING!=='true')return env;
 const route=(await db.doc('dm4Commission/'+ID).get()).data();
 return route?.confirmed?routeEnv(env,route):null;
}
async function receive(update,adapters,env=process.env){
  if(env.DM4_MANAGED_ROUTING==='true'){
    if(env.DAN_MART_ROUND_4_LIVE!=='true')return false;
    env=await resolve(adapters.adminDb(),env);
    if(!env)return false;
  }
  const msg=update.business_message||update.edited_business_message||update.deleted_business_messages;
  if(env.DM4_TELEGRAM_MODE==='account'){
    if(!msg?.business_connection_id||typeof msg.business_connection_id!=='string'||
      sha(msg.business_connection_id)!==env.DM4_TELEGRAM_CONNECTION_SHA256)return false;
  }else if(!(env.DM4_TELEGRAM_CHAT_IDS||'').split(',').some(v=>v.trim()===String(msg?.chat?.id)))return false;
  const scoped=telegramEnv(env);
  if(!scoped)return false;
  return require('../yoas/intake.cjs').receive(update,{...adapters,env:scoped,scope:ID});
}
module.exports={resolve,routeEnv,receive,telegramEnv};
