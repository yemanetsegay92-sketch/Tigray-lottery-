'use strict';
const {ID,control,sha,audit}=require('./policy.cjs');
async function link(db,m,token,env=process.env,api){
 if(!/^\/dm4link [a-f0-9]{32}$/.test(m?.text||'')||!m.business_connection_id||m.chat?.type!=='private'||
    m.from?.id!==m.chat.id||m.from?.is_bot!==false||m.forward_origin||m.sender_business_bot||m.is_from_offline||
    !Number.isSafeInteger(m.date)||Math.abs(Date.now()-m.date*1000)>600000)return false;
 const doc=db.doc('dm4Commission/'+ID),valid=x=>x&&!x.pin&&x.until>Date.now()&&sha(m.text.slice(9))===x.challenge;
 if(!valid((await doc.get()).data()))return false;
 const c=await (api||require('../yoas/intake.cjs').reader(token())).connection(m.business_connection_id);
 if(!c?.is_enabled||c.id!==m.business_connection_id||!Number.isSafeInteger(c.user?.id)||c.user.id<=0||
   c.user.id===m.from.id||String(c.user.id)===env.YOAS_OWNER_ID)return false;
 return db.runTransaction(async tx=>{
  const [ctl,s]=await tx.getAll(control(db),doc);
  if(!valid(s.data())||ctl.data()?.active!==false)return false;
  tx.update(doc,{pin:sha(c.id),owner:String(c.user.id),challenge:null,until:0,linkedAt:new Date()});
  audit(tx,db,{uid:'telegram-business'},'telegram_route_staged',ID);
  return true;
 });
}
module.exports={link};
