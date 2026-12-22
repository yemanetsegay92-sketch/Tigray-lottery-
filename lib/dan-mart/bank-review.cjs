'use strict';
const {ID,ref,control,authorize,gate,ft,key,sha,ledgerState,insist,audit}=require('./policy.cjs');
const {internal,resolve,reserved}=require('./internal-credit.cjs');
const {paymentClaimRef,createPaymentClaim}=require('../payment-claims');
const {issue}=require('./draw.cjs');
const {readFinalReceipt}=require('../checket-private-receipt');
const clear=new Set(['','sender_receiver_reconciliation','checket_unresolved','provider_outcome_unknown','incomplete_evidence']);
const clean=s=>typeof s==='string'?s.trim().toUpperCase():'';
async function reviewPayment(db,actor,p,deps={}){
 const lookup=clean(p.receiverReference),sender=clean(p.senderReference);
 insist(/^dm4_[a-f0-9]{64}$/.test(p.id)&&(ft(lookup)||internal(lookup))&&(!sender||ft(sender)),'check_references',400);
 const doc=ref(db,'Orders',p.id);
 const before=(await doc.get()).data();
 insist(authorize((await control(db).get()).data(),actor)==='administrator');
 insist(before?.state==='review'&&before.proofPath&&before.updatedAt.toMillis()===p.at,'refresh_review',409);
 const commit=p.op==='approve-bank';
 if(commit){
   insist(p.confirmed===true&&p.currency==='ETB'&&
     Number.isSafeInteger(p.paidMs)&&typeof p.note==='string'&&p.note.trim().length>=12&&p.note.length<=400,'bank_confirmation_required',400);
   const file=await (deps.read||readFinalReceipt)({...before,lotteryId:db.online||ID});
   insist(sha(file.buffer)===before.digest,'proof_changed',409);
 }
 return db.runTransaction(async tx=>{
   const g=await gate(tx,db,actor,deps.env||process.env);
   const {account:ACCOUNT,price:PRICE,revision}=g.settings;
   insist(g.role==='administrator');
   insist((before.paymentRevision??0)===revision,'prior_payment_settings',409);
   if(commit)insist(p.account===ACCOUNT.number&&p.holder===ACCOUNT.holderName&&p.amount===PRICE,'bank_confirmation_required',400);
   const credit=await resolve(tx,db,lookup);
   const [order,bank,proof,prior,provider]=await tx.getAll(doc,credit,ref(db,'Proofs',before.digest),
     ref(db,'Sales',p.id),ref(db,'Evidence',p.id));
   const r=order.data(),b=bank.data(),now=Date.now();
   const receiver=b?.receiverReference||lookup,yoas=b?.internalReference||'';
   const noFt=internal(receiver);
   const trace=clean(p.statementTrace).replace(/[ ._/-]/g,'');
   if(noFt&&commit){
     insist(/^[0-9a-f]{64}$/.test(b?.smsHash||''),'original_sms_required',409);
     insist(p.originalChecked===true&&/^(?!FT|YOAS)(?=[A-Z0-9]*[0-9])[A-Z0-9]{8,64}$/.test(trace)&&trace!==ACCOUNT.number&&
       trace!==sender&&trace!==String(p.paidMs)&&trace!==String(p.amount),'independent_statement_trace_required',400);
   }
   const statementClaim=noFt&&commit?'DM4TRACE-'+key('statement',ACCOUNT.number,trace):'';
   if(statementClaim)insist(!(await tx.get(paymentClaimRef(db,statementClaim))).exists,'statement_already_used',409);
   insist(r?.id===p.id&&r.state==='review'&&r.updatedAt.toMillis()===p.at&&r.digest===before.digest&&
     r.proofPath===before.proofPath&&proof.data()?.id===p.id&&!r.ticket&&!prior.exists,'refresh_review',409);
   insist(clear.has(r.alert||'')&&r.flags.every(f=>['ft_unclear','amount_unknown'].includes(f))&&r.missing.length===0&&
     r.names.length===1&&r.phones.length===1&&r.createdAt.toMillis()>=g.cutoff&&r.first>=g.cutoff&&
     (r.cents==null||r.cents===Math.round(PRICE*100)),'submission_conflict',409);
   insist((!r.reference||sender===r.reference)&&(!r.senderReference||sender===r.senderReference)&&(!r.debit||sender)&&
     (!r.receiverReference||receiver===r.receiverReference),'check_sender_and_receiver',409);
   const v=provider.data()?.verification;
   insist(!v||(!v.providerDuplicate&&!['failed','reversed','cancelled','refunded'].includes(String(v.status).toLowerCase())&&
     (v.amount==null||v.amount===PRICE)&&(!v.currency||v.currency==='ETB')&&
     (!v.reportedTransactionNumber||[sender,receiver].includes(v.reportedTransactionNumber))&&
     !['mismatch','fail'].includes(v.providerReceiverCheck)&&!['mismatch','fail','masked_suffix_mismatch'].includes(v.receiverAccountStatus)&&
     !['mismatch','fail'].includes(v.providerAmountCheck)&&!['fail','failed'].includes(v.providerCheckStatus)&&
     (!v.maskedReceiverSuffix||ACCOUNT.number.endsWith(String(v.maskedReceiverSuffix)))&&
     (!v.transactionDate||(Date.parse(v.transactionDate)>=g.cutoff&&Date.parse(v.transactionDate)<=now&&
       (!commit||Date.parse(v.transactionDate)===p.paidMs)))&&
     (!v.receiverName||clean(v.receiverName)===ACCOUNT.holderName)),'provider_conflict',409);
   insist(b&&b.reference===receiver&&(noFt?!b.receiverReference&&yoas===lookup:b.receiverReference===receiver)&&!b.consumedBy&&
     b.receivedAt.toMillis()>=g.cutoff&&ledgerState(b,g,now)!=='conflict'&&
     (await tx.get(ref(db,'BankEvents',b.event))).data()?.reference===(yoas||receiver),'incoming_credit_required',409);
   const references=[...new Set([receiver,sender,yoas].filter(Boolean))],missing=[];
   for(const value of references){
     const idx=ref(db,'References',key(value));
     const [claim,owner,attempt]=await tx.getAll(paymentClaimRef(db,value),idx,ref(db,'Attempts',key(value)));
     const elsewhere=await tx.get(db.collection('ticketRequests').where('reference','==',value).limit(1));
     insist(!claim.exists&&elsewhere.empty&&(!owner.exists||owner.data().id===r.id)&&(!attempt.exists||attempt.data().id===r.id),'payment_already_linked',409);
     if(value!==receiver&&value!==yoas)insist(!(await tx.get(await resolve(tx,db,value))).exists,'two_bank_credits',409);
     if(!owner.exists)missing.push(idx);
   }
   const version=key(r.id,p.at,r.digest,receiver,sender,b.hash,b.event,actor.uid,provider.updateTime?.toMillis()||0);
   if(!commit){
     audit(tx,db,actor,'access_bank_match',p.id,{internalReference:yoas,receiverReference:noFt?'':receiver,senderReference:sender});
     return {version,internalReference:yoas,bankReference:b.receiverReference||'',needsTrace:noFt,cents:b.cents,paidMs:b.paidMs,receivedAt:b.receivedAt.toMillis(),tail:b.tail,state:b.state};
   }
   insist(p.version===version&&p.paidMs>=g.cutoff&&p.paidMs<=now&&(!b.paidMs||b.paidMs===p.paidMs)&&
     p.paidMs<=b.receivedAt.toMillis()+60000,'credit_changed_or_invalid_date',409);
   const link={internalReference:yoas,receiverReference:noFt?'':receiver};
   const evidence={...link,...(noFt?{statementClaim,originalChecked:true,smsHash:b.smsHash||''}:{}),senderReference:sender,bankTime:p.paidMs,creditEvent:b.event,creditHash:b.hash,
     accountTail:b.tail,amount:PRICE,currency:'ETB',reviewer:actor.uid,confirmedAt:new Date(now),note:p.note.trim(),
     previousAlert:r.alert||'',previousFlags:r.flags,source:'receiving_bank_record'};
   const approved=await issue(tx,db,actor,g,{...r,reference:receiver,senderReference:sender,...link,bankReview:evidence},
     paymentClaimRef(db,receiver),'manual_bank');
   if(statementClaim)reserved(tx,db,statementClaim,r.id,actor.uid,'statement');
   if(yoas&&yoas!==receiver)reserved(tx,db,yoas,r.id,actor.uid,'yoas');
   if(sender&&sender!==receiver)createPaymentClaim(tx,paymentClaimRef(db,sender),{requestId:r.id,lotteryId:db.online||ID,createdBy:actor.uid,at:new Date(now),reference:sender,bankCategory:'sender'});
   for(const idx of missing)tx.create(idx,{id:r.id,at:new Date(now)});
   tx.update(credit,{consumedBy:r.id});
   tx.update(doc,{...approved,reference:receiver,senderReference:sender,...link,bankTime:p.paidMs,
     bankReview:evidence,attention:false,flags:[],alert:''});
   audit(tx,db,actor,'manual_bank_approved',r.id,{...evidence,channel:r.channel,ticket:approved.ticket});
   return {state:'approved',ticket:approved.ticket};
 });
}
module.exports={reviewPayment};
