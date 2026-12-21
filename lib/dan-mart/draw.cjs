'use strict';
const {randomInt}=require('node:crypto');
const {ID,SIZE,PRICE,ref,sha,insist,audit}=require('./policy.cjs');
const {createPaymentClaim}=require('../payment-claims');

// Sparse Fisher-Yates. The lottery counter serializes all commits. Draw again on
// a transaction retry, never reuse a slot chosen against an obsolete document.
async function choose(tx,db,lottery,random=randomInt){
  const remaining=SIZE+1-lottery.nextTicketNumber;
  insist(Number.isSafeInteger(remaining)&&remaining>0&&remaining<=SIZE,'invalid_inventory',409);
  const picked=random(remaining),last=remaining-1;
  insist(Number.isSafeInteger(picked)&&picked>=0&&picked<=last,'invalid_draw',409);
  const slot=n=>ref(db,'Slots',String(n));
  const a=slot(picked),b=slot(last);
  const value=async (doc,index)=>(await tx.get(doc)).data()?.number??index+1;
  const number=await value(a,picked);
  const tail=picked===last?number:await value(b,last);
  insist([number,tail].every(n=>Number.isInteger(n)&&n>=1&&n<=SIZE)&&
    (picked===last||tail!==number),'invalid_inventory',409);
  return {number,remaining,picked,apply(){
    if(picked!==last)tx.set(a,{number:tail});
    tx.delete(b);
  }};
}
async function issue(tx,db,actor,g,row,claim,method){
  const choice=await choose(tx,db,g.l);
  const {number,picked,remaining}=choice;
  const label=String(number).padStart(6,'0');
  const now=new Date(),by='dm4:'+method,requestId=row.id,reference=row.reference;
  const phone=row.phones[0];
  choice.apply();
  tx.update(g.lottery,{nextTicketNumber:g.l.nextTicketNumber+1});
  createPaymentClaim(tx,claim,{requestId,lotteryId:ID,createdBy:by,at:now,reference,bankCategory:'cbe'});
  tx.create(db.collection('tickets').doc(ID+'_'+number),{
    lotteryId:ID,number,label,requestId,assignedAt:now,assignedBy:by});
  tx.create(db.collection('ticketRequests').doc(requestId),{
    requestId,lotteryId:ID,lotteryName:g.l.name,status:'approved',quantity:1,
    name:row.names[0],phone,phoneHash:sha(phone),price:PRICE,total:PRICE,
    reference,originalCustomerReference:reference,paymentClaimProtection:'consumed_reference',
    proofPath:row.proofPath,proofMime:row.proofMime,proofBytes:row.proofBytes,
    ticketNumbers:[number],ticketLabels:[label],createdAt:row.createdAt,reviewedAt:now,
    reviewedBy:by,source:row.channel,verificationMethod:method});
  tx.create(db.collection('auditLogs').doc(),{action:'approveRequest',requestId,lotteryId:ID,
    ticketNumbers:[number],adminId:by,createdAt:now});
  audit(tx,db,actor,'ticket_issued',requestId,{picked,remaining,number,method});
  return {state:'approved',ticket:label,method,updatedAt:now};
}
module.exports={choose,issue};
