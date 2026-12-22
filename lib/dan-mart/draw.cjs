'use strict';
const {lookup,terms}=require('./search.cjs');
const {randomInt}=require('node:crypto');
const {ID,SIZE,ref,sha,insist,audit}=require('./policy.cjs');
const {createPaymentClaim}=require('../payment-claims');

// The historical and live paths use the same canonical document. Old
// unpadded numeric IDs therefore reserve every equivalent printed label.
const ticketRef=(db,label)=>db.collection('dm4Tickets').doc(ID+'_'+String(label).replace(/^0+(?=\d)/,''));
// Rejection sampling over a growing numeric space. Both the sold counter and
// the exact selected document are read inside the transaction. Firestore
// retries on concurrent sales or imports. Never recycle a historical ID.
async function choose(tx,db,lottery,random=randomInt){
  const next=lottery.nextTicketNumber;
  insist(Number.isSafeInteger(next)&&next>0&&next<Number.MAX_SAFE_INTEGER,'invalid_inventory',409);
  let upper=SIZE;
  while(next>upper/2&&upper<99999999999999)upper=upper*10+9;
  for(let i=0;i<40;i++){
    const picked=random(upper);
    insist(Number.isSafeInteger(picked)&&picked>=0&&picked<upper,'invalid_draw',409);
    const number=picked+1,doc=ticketRef(db,number);
    if(!(await tx.get(doc)).exists)return {number,doc,picked,upper};
    if(i%8===7&&upper<99999999999999)upper=upper*10+9;
  }
  insist(false,'allocation_contended',409);
}
async function issue(tx,db,actor,g,row,claim,method){
  const choice=await choose(tx,db,g.l);
  const {number,picked,upper}=choice;
  const label=String(number).padStart(6,'0');
  const now=new Date(),by=row.bankReview?actor.uid:'dm4:'+method,requestId=row.id,reference=row.reference;
  const phone=row.phones[0];
  if(db.online)require('./online.cjs').count(tx,db,new Date(now.getTime()+10800000).toISOString().slice(0,10),row.createdBy,row.operator,row.channel,g.l.price);
  tx.update(g.lottery,{nextTicketNumber:g.l.nextTicketNumber+1,max:null,expandable:true});
  createPaymentClaim(tx,claim,{requestId,lotteryId:db.online||ID,createdBy:by,at:now,reference,bankCategory:reference.startsWith('YOAS-')?'yoas':'cbe'});
  const search=terms({...row,ticket:label});
  tx.create(choice.doc,{drawEligible:true,search,
    lotteryId:db.online||ID,number,label,requestId,assignedAt:now,assignedBy:by});
  tx.create(db.collection('dm4Sales').doc(requestId),{
    ...(db.online?{submittedBy:row.createdBy,operator:row.operator||'',internalReference:row.internalReference||''}:{}),requestId,search,lotteryId:db.online||ID,lotteryName:g.l.name,status:'approved',quantity:1,
    name:row.names[0],phone,phoneHash:sha(phone),price:g.l.price,total:g.l.price,paymentRevision:g.settings.revision,
    reference,originalCustomerReference:row.bankReview?row.senderReference:reference,...(row.bankReview?{bankReview:row.bankReview,internalReference:row.internalReference||'',receiverReference:row.receiverReference,senderReference:row.senderReference}:{}),paymentClaimProtection:'consumed_reference',
    proofPath:row.proofPath,proofMime:row.proofMime,proofBytes:row.proofBytes,
    ticketNumbers:[number],ticketLabels:[label],createdAt:row.createdAt,reviewedAt:now,
    reviewedBy:by,source:row.channel,verificationMethod:method});
  tx.create(db.collection('dm4SaleAudit').doc(),{action:'approveRequest',requestId,lotteryId:db.online||ID,
    ticketNumbers:[number],adminId:by,createdAt:now});
  audit(tx,db,actor,'ticket_issued',requestId,{picked,upper,number,method});
  return {state:'approved',search,ticket:label,method,updatedAt:now};
}
module.exports={choose,issue,ticketRef};
