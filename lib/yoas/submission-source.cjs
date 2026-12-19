'use strict';
const {target,grantRef,permitted}=require('./pilot.cjs');
const {mailbox,readEvent}=require('./queue.cjs');
const {eligible}=require('./checkout-policy.cjs');
const {activationRef}=require('../cbe-auto-activation');
const {WINDOW}=require('../../tools/yoas-desktop/app/inbox.cjs');
const {TTL}=require('./settings.cjs');
const unique=values=>[...new Set(values)];
function check(condition,reason='checkout_changed'){
  if(!condition)throw Object.assign(Error('Review required'),{yoasReview:reason});
}

// The paired device identifies already delivered parts. It cannot supply names,
// amounts, destinations or files. Read the entire bounded pilot batch so a client
// cannot hide conflicting messages by leaving their IDs out of its request.
async function source(db,p,ids,tx){
  const get=ref=>tx?tx.get(ref):ref.get();
  const events=mailbox(db,p.box);
  const [gateDoc,lot,activation,group,head]=await Promise.all([
    get(grantRef(db)),get(db.collection('lotteries').doc(target)),get(activationRef(db,target)),
    get(events.where('batch','==',p.batch).limit(101)),get(events.orderBy('sort').limit(1))
  ]);
  const gate=gateDoc.data();
  check(permitted(p,gate),'pilot_disabled');
  check(eligible(lot.data(),activation.data()),'lottery_unavailable');
  check(group.size<=100&&head.empty,'conversation_changed');
  const parts=group.docs.map(doc=>{
    const row=doc.data();
    check(!row.sort&&row.expiresAt.toMillis()>Date.now(),'conversation_changed');
    const event=readEvent(p.cfg,doc);
    check(doc.id===p.cfg.label('message',event.scope,event.mid),'conversation_changed');
    return {doc,event,version:row.version};
  });
  const selected=parts.filter(part=>ids.includes(part.doc.id));
  check(selected.length===ids.length&&selected.every(({event:e})=>
    e.kind==='message'&&e.batch===p.batch&&permitted(p,gate,e.date)),'conversation_changed');
  const scope=selected[0].event.scope;
  const dates=selected.map(part=>part.event.date);
  const first=Math.min(...dates),last=Math.max(...dates);
  check(last-first<=WINDOW&&selected.every(x=>x.event.scope===scope),'conversation_changed');
  const images=selected.filter(x=>x.event.count);
  const names=unique(selected.flatMap(x=>x.event.fields.names));
  const phones=unique(selected.flatMap(x=>x.event.fields.phones));
  check(images.length===1&&names.length===1&&phones.length===1&&/^0[79]\d{8}$/.test(phones[0]),
    'conversation_changed');
  const image=images[0];
  for(const {event:e} of parts){
    if(e.scope!==scope||e.date<first-WINDOW||e.date>last+WINDOW)continue;
    check(e.kind==='message'&&e.batch===p.batch&&!e.fields.flags.length&&
      (!e.count||e.digest===image.event.digest)&&e.fields.names.every(n=>n===names[0])&&
      e.fields.phones.every(n=>n===phones[0]),'conversation_changed');
  }
  const owner=p.cfg.label('order',target,p.batch,scope,selected.map(x=>[x.doc.id,x.version]));
  return {name:names[0],phone:phones[0],image,owner,expiresAt:new Date((first+TTL)*1000)};
}
module.exports={check,source};
