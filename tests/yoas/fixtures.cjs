'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {readFileSync,mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {seconds}=require('../../lib/yoas/settings.cjs');
const card=readFileSync(join(__dirname,'test-card.png'));
const token=randomBytes(32).toString('base64url');
const env={
  VERCEL_ENV:'production',TELEGRAM_CHAT_DEMO_ENABLED:'false',YOAS_INTAKE_ENABLED:'true',
  TELEGRAM_ADMIN_WEBHOOK_SECRET:randomBytes(24).toString('hex'),
  YOAS_OWNER_ID:'101',YOAS_TEST_CHAT_IDS:'202,303',
  YOAS_QUEUE_KEY_HEX:randomBytes(32).toString('hex'),
  YOAS_DEVICE_SHA256:createHash('sha256').update(token).digest('hex')
};
function message(id,mid,content,date=seconds()){
  return {business_connection_id:'fixture',chat:{id,type:'private'},from:{id,is_bot:false},
    date,message_id:mid,...(typeof content==='string'?{text:content}:content)};
}
function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'yoas-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
module.exports={env,token,card,message,temp};
