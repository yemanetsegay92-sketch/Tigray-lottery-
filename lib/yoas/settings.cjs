'use strict';
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const id = value => /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
const sha = value => createHash('sha256').update(value).digest('hex');
const seconds = () => Math.floor(Date.now()/1000);

function settings(env=process.env,{accountMailbox=false}={}) {
  if(env.VERCEL_ENV!=='production'||env.YOAS_INTAKE_ENABLED!=='true') return null;
  const owner=env.YOAS_OWNER_ID;
  const testers=accountMailbox?[]:(env.YOAS_TEST_CHAT_IDS||'').split(',').map(v=>v.trim());
  const key=env.YOAS_QUEUE_KEY_HEX;
  const device=env.YOAS_DEVICE_SHA256;
  if(!env.TELEGRAM_ADMIN_WEBHOOK_SECRET?.trim() || !id(owner) || testers.length>10 ||
    !testers.every(n=>id(n)&&n!==owner) || !/^[a-f0-9]{64}$/.test(key) ||
    !/^[a-f0-9]{64}$/.test(device) || key===device) throw Error('Incomplete intake configuration');
  const secret=Buffer.from(key,'hex');
  const label=(...parts)=>createHmac('sha256',secret).update(JSON.stringify(['yoas-v1',owner,...parts])).digest('hex');
  const chats=new Map(testers.map(n=>[Number(n),label('mailbox',n)]));
  if(accountMailbox)chats.set('account',label('dm4-inbound',owner,env.DM4_CONNECTION_PIN));
  const authorize=header=>{
    const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(header||'')?.[1];
    return !!token && timingSafeEqual(Buffer.from(sha(token),'hex'),Buffer.from(device,'hex'));
  };
  return {owner:Number(owner),chats,label,authorize,key:Buffer.from(label('encryption'),'hex')};
}

module.exports={settings,sha,seconds,TTL:86400,LIMIT:8000000};
