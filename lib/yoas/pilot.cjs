'use strict';
const {settings,TTL}=require('./settings.cjs');
const target='t7880Io8RCANex7Owlob';
const action='yoas-submit-test-222';

// A Vercel production deployment, a single paired device and a single intake
// chat are required. A separate Firestore grant can be revoked mid-checkout.
function pilot(env=process.env){
  if(env.YOAS_PURCHASE_TARGET!==target||env.YOAS_PURCHASE_ENABLED!=='true'||
    !/^[a-f0-9]{32}$/.test(env.YOAS_PURCHASE_RUN||'')||
    env.YOAS_TEST_CHAT_IDS!==env.YOAS_PURCHASE_CHAT_ID)return null;
  const cfg=settings(env);
  if(!cfg||cfg.chats.size!==1)return null;
  const [chat,box]=[...cfg.chats][0];
  const run=env.YOAS_PURCHASE_RUN,device=env.YOAS_DEVICE_SHA256;
  const batch=cfg.label('test-222',target,box,device,run);
  return {cfg,chat,box,device,run,batch};
}
function grantRef(db){return db.collection('yoasPurchaseGates').doc(target);}
function permitted(p,gate,date,now=Date.now()){
  if(!p||gate?.enabled!==true||gate.run!==p.run||gate.device!==p.device||
    gate.mailbox!==p.box||gate.price!==10||gate.lotteryId!==target)return false;
  const start=gate.opensAt?.toMillis?.(),end=gate.closesAt?.toMillis?.();
  return Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&now<end&&end-start<=TTL*1000&&
    (date===undefined||(Number.isSafeInteger(date)&&date*1000>=start&&date*1000<end&&date*1000<=now+30000));
}
module.exports={target,action,pilot,grantRef,permitted};
