'use strict';
const {ID,key,ft,ref,gate,insist,audit,binding,ledgerState}=require('./policy.cjs');
const {paymentClaimRef,createPaymentClaim}=require('../payment-claims');
const internal=s=>typeof s==='string'&&/^YOAS-[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/.test(s);
const credit=(db,id)=>ref(db,'Credits',key(id));
const alias=(db,number)=>ref(db,'CreditAliases',key(number));
async function resolve(tx,db,value){
 const idx=ft(value)?(await tx.get(alias(db,value))).data():null;
 return credit(db,idx?.internalReference||value);
}
function reserved(tx,db,number,id,by,category){
 createPaymentClaim(tx,paymentClaimRef(db,number),{requestId:id,lotteryId:db.online||ID,createdBy:by,at:new Date(),reference:number,bankCategory:category});
}
// The original ledger document never moves. A late bank number is a unique
// lookup path to that document, even when its payment has already been spent.
async function record(tx,db,actor,g,p,manual=false){
 const code=p.internalReference,doc=credit(db,code),now=Date.now();
 insist(internal(code)&&(!p.reference||ft(p.reference)),'invalid_credit',400);
 const snap=await tx.get(doc),old=snap.data();
 if(manual)insist(old&&!old.receiverReference&&!old.conflict&&p.reference,'refresh_ledger',409);
 const number=p.reference||old?.receiverReference||'';
 const event=ref(db,'BankEvents',p.event),source=(await tx.get(event)).data();
 const unchanged=old&&(!p.reference||p.reference===old.receiverReference)&&!p.conflict&&
  old.cents===p.cents&&old.event===p.event&&old.tail===p.tail&&old.currency===p.currency&&old.deviceBinding===binding(g.receiver,g.settings)&&
  (!p.smsHash||!old.smsHash||p.smsHash===old.smsHash);
 if(!manual&&unchanged&&old.receiverReference&&!p.reference)return {state:'recorded'};
 const incoming=manual?{...old,reference:number,receiverReference:number,pendingReason:''}:{
   ...(db.online?{senderName:String(p.senderName||'').slice(0,120),senderBank:String(p.senderBank||'').slice(0,80),observedMs:p.observedMs,account:g.settings.account.number}:{}),
   internalReference:code,reference:number||code,receiverReference:number,event:p.event,cents:p.cents,
   tail:String(p.tail||'').slice(0,16),currency:String(p.currency||'').slice(0,8),state:String(p.state||'').slice(0,16),
   receiver:String(p.receiver||'').slice(0,32),holder:String(p.holder||'').trim().toUpperCase().slice(0,96),
   bankReceipt:p.bankReceipt===true,paidMs:p.paidMs??null,deviceBinding:binding(g.receiver,g.settings),
   smsHash:old?.smsHash||(/^[0-9a-f]{64}$/.test(p.smsHash)?p.smsHash:''),
   sourceKind:old?.sourceKind||(p.sourceKind==='v2'?'v2':'sms'),
   pendingReason:number?'':p.pendingReason==='v2_pending'?'v2_pending':'no_ft'};
 const hash=manual?key(old.hash,number):key(incoming,!!p.conflict);
 if(old?.hash===hash)return {state:'recorded'};
 let id=old?.consumedBy,late=false;
 const [internalClaim,internalIndex]=await tx.getAll(paymentClaimRef(db,code),ref(db,'References',key(code)));
 let clash=!!(old?.conflict||p.conflict||source&&source.reference!==code||
   old&&(old.event!==p.event||old.cents!==p.cents||old.deviceBinding!==binding(g.receiver,g.settings)||
     old.smsHash&&p.smsHash&&old.smsHash!==p.smsHash||old.receiverReference&&number!==old.receiverReference||
     old.state==='completed'&&incoming.state!=='completed'||['holder','receiver','paidMs'].some(k=>old[k]&&old[k]!==incoming[k]))||
   internalClaim.exists&&internalClaim.data().requestId!==id||internalIndex.exists&&internalIndex.data().id!==id||
   ledgerState({...incoming,cents:Math.round(g.settings.price*100)},g,now)==='conflict');
 let other,otherId,owner,claim,lookup;
 if(number){
   [lookup,claim,owner]=await tx.getAll(alias(db,number),paymentClaimRef(db,number),ref(db,'References',key(number)));
   other=await tx.get(credit(db,lookup.data()?.internalReference||number));
   const foreign=await tx.get(db.collection('ticketRequests').where('reference','==',number).limit(1));
   const attempt=await tx.get(ref(db,'Attempts',key(number)));
   otherId=other.data()?.consumedBy||owner.data()?.id;
   // A provider-confirmed payment may have arrived before the collector synced.
   // Only the exact consumed global FT and same private register can bind it.
   if(db.online&&!id&&!clash&&claim.exists&&claim.data().lotteryId===db.online&&otherId&&
      claim.data().requestId===otherId&&owner.data()?.id===otherId&&!internalClaim.exists&&!internalIndex.exists){
     const prior=(await tx.get(ref(db,'Orders',otherId))).data();
     if(prior?.method==='checket'&&prior.state==='approved'&&!prior.internalReference&&prior.reference===number&&
        prior.cents===incoming.cents&&prior.paymentRevision===g.settings.revision&&(!incoming.paidMs||incoming.paidMs===prior.bankTime)){
       id=otherId;late=true;
     }
   }
   clash||=!!(lookup.exists&&lookup.data().internalReference!==code||other.exists&&other.id!==doc.id||
     !foreign.empty||claim.exists&&claim.data().requestId!==id||id&&owner.exists&&owner.data().id!==id||
     id&&attempt.exists&&attempt.data().id!==id);
 }
 const sale=id?(await tx.get(ref(db,'Orders',id))).data():null;
 if(id&&(!sale||sale.state!=='approved'||incoming.paidMs&&sale.bankTime!==incoming.paidMs))clash=true;
 const problem=ref(db,'Gaps',key('internal_conflict',code,p.event,number));
 const previous=clash?await tx.get(problem):null;
 if(clash){
   if(manual)insist(false,'bank_reference_conflict',409);
   if(previous.exists)return {state:'conflict'};
   tx.create(problem,{channel:'collector',state:'open',problem:'Check internal credit '+code,at:new Date(now)});
   if(other?.exists&&other.id!==doc.id)tx.update(other.ref,{conflict:true});
   if(source&&source.reference!==code)tx.update(credit(db,source.reference),{conflict:true});
   for(const target of new Set([id,otherId].filter(Boolean)))tx.update(ref(db,'Orders',target),{attention:true,alert:'bank_conflict',updatedAt:new Date(now)});
   if(old)tx.update(doc,{conflict:true});
   else tx.create(doc,{...incoming,reference:code,receiverReference:'',hash,conflict:true,receivedAt:new Date(now)});
   audit(tx,db,actor,'internal_credit_conflict',code,{event:p.event,number});
   return {state:'conflict'};
 }
 if(!source)tx.create(event,{reference:code});
 if(number&&!lookup.exists)tx.create(alias(db,number),{internalReference:code,event:p.event});
 if(late){
   reserved(tx,db,code,id,'dm4:checket','yoas');
   const changes={internalReference:code,receiverReference:number,search:require('./search.cjs').terms({...sale,internalReference:code,receiverReference:number})};
   for(const col of ['Orders','Sales'])tx.update(ref(db,col,id),changes);
   tx.update(require('./draw.cjs').ticketRef(db,sale.ticket),{search:changes.search});
   incoming.consumedBy=id;
   audit(tx,db,actor,'late_ledger_link',id,{number,internalReference:code});
 }else if(id&&number&&!old.receiverReference){
   if(!claim.exists)reserved(tx,db,number,id,actor.uid||actor.device,'cbe');
   if(!owner.exists)tx.create(owner.ref,{id,at:new Date(now)});
   const fields={receiverReference:number,'bankReview.laterBankReference':number,
     search:require('./search.cjs').terms({...sale,receiverReference:number})};
   for(const name of ['Orders','Sales'])tx.update(ref(db,name,id),fields);
   tx.update(require('./draw.cjs').ticketRef(db,sale.ticket),{search:fields.search});
 }
 tx.set(doc,{...old,...incoming,hash,conflict:false,receivedAt:old?.receivedAt||new Date(now)});
 audit(tx,db,actor,number&&!old?.receiverReference?'internal_ft_attached':'internal_credit_recorded',code,
   {number,event:p.event,hash,requestId:id||null,...(manual?{note:p.note.trim()}:{} )});
 return {state:'recorded'};
}
async function attach(db,actor,p,env){
 insist(internal(p.internalReference)&&ft(p.reference)&&typeof p.note==='string'&&p.note.trim().length>=12&&p.note.length<=400&&p.confirmed===true,'confirm_bank_link',400);
 return db.runTransaction(async tx=>{
  const g=await gate(tx,db,actor,env||process.env);
  insist(g.role==='administrator');
  const b=(await tx.get(credit(db,p.internalReference))).data();
  insist(b&&b.deviceBinding===binding(g.receiver,g.settings)&&b.hash===p.version,'refresh_ledger',409);
  return record(tx,db,actor,g,{...p,event:b.event,cents:b.cents},true);
 });
}
module.exports={record,internal,resolve,reserved,attach};
