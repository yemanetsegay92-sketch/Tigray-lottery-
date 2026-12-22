'use strict';
const internal=require('./internal-credit.cjs');
const {lookup,terms}=require('./search.cjs');
const {ID,SIZE,sha,key,ft,ref,insist,binding,gate,official,ledgerState,audit}=require('./policy.cjs');
const {identity,part,merge}=require('./intake.cjs');
const {issue}=require('./draw.cjs');
const {paymentClaimRef}=require('../payment-claims');
const {verifyCheckEtPayment}=require('../checket-verify');
const {readFinalReceipt}=require('../checket-private-receipt');
const result=(id,state)=>({id,state});
const index=(db,ft)=>ref(db,'References',key(ft));
const ledger=(db,ft)=>ref(db,'Credits',key(ft));
const order=(db,id)=>ref(db,'Orders',id);
// A receipt can trigger review before the name and phone arrive. Keep
// collecting that same thread without ever clearing the review reason.
const collecting=row=>row?.state==='incomplete'||(row?.state==='review'&&row.missing.length>0&&
  !row.flags.some(f=>['multiple_receipts','ambiguous_customer','outside_match_window','outside_intake_window'].includes(f)));

function service(db,options={}){
  const deps={env:process.env,...options,online:db.online};
  const guard=(tx,actor)=>gate(tx,db,actor,deps.env);
  async function credit(actor,p){
    insist(actor.channel==='collector' && (ft(p.reference)||internal.internal(p.internalReference)) && Number.isSafeInteger(p.cents) &&
      p.cents>0 && typeof p.event==='string' && /^[a-f0-9]{64}$/.test(p.event),'bad_credit',400);
    return db.runTransaction(async tx=>{
      // A pause disables all issuance. Keep authenticated SMS intake and retries running.
      let g;
      if(db.online){
        const {control,authorize,roster,payment}=require('./policy.cjs');
        const cfg=(await tx.get(control(db))).data();
        insist(cfg?.online===db.online&&Number.isSafeInteger(cfg.configuredMs)&&authorize(cfg,actor)==='collector'&&internal.internal(p.internalReference));
        g={managed:true,settings:payment(cfg),receiver:roster(cfg),cutoff:cfg.configuredMs};
      }else g=await guard(tx,actor);
      if((g.managed||g.settings.revision)&&(!require('./policy.cjs').collectorMatch(p,g.settings)||p.observedMs<g.cutoff||!Number.isSafeInteger(p.observedMs))){
        const gap=ref(db,'Gaps',key('settings',p.event));
        tx.set(gap,{channel:'collector',state:'open',problem:'credit requires receiver reconciliation',at:new Date()});
        audit(tx,db,actor,'credit_held_settings',gap.id,{event:p.event});
        return {state:'review'};
      }
      if(p.internalReference)return internal.record(tx,db,actor,g,p);
      const doc=await internal.resolve(tx,db,p.reference);
      const receiptKey=ref(db,'BankEvents',p.event);
      const [existing,event,link]=await tx.getAll(doc,receiptKey,index(db,p.reference));
      const old=existing.data(),now=Date.now();
      if(old?.internalReference){
        if(old.event===p.event)return internal.record(tx,db,actor,g,{...p,internalReference:old.internalReference});
        tx.update(doc,{conflict:true});
        if(old.consumedBy)tx.update(order(db,old.consumedBy),{attention:true,alert:'bank_conflict',updatedAt:new Date()});
        audit(tx,db,actor,'conflicting_ft_event',doc.id,{event:p.event});
        return {state:'conflict'};
      }
      const r={reference:p.reference,receiverReference:p.reference,event:p.event,cents:p.cents,tail:String(p.tail||'').slice(0,16),
        currency:String(p.currency||'').slice(0,8),state:String(p.state||'').slice(0,16),
        paidMs:p.paidMs??null,receiver:String(p.receiver||'').slice(0,32),
        holder:String(p.holder||'').trim().toUpperCase().slice(0,96),
        bankReceipt:p.bankReceipt===true,deviceBinding:binding(g.receiver,g.settings),conflict:p.conflict===true};
      const hash=key(r);
      if(existing.data()?.hash===hash)return {state:ledgerState(old,g,now)};
      const conflict=!!(old && (old.conflict||old.event!==p.event||old.cents!==r.cents||
        old.deviceBinding!==r.deviceBinding || ['holder','receiver','paidMs'].some(k=>old[k]&&r[k]!==old[k])||
        (old.state==='completed' && r.state!=='completed'))) ||
        (event.exists&&event.data().reference!==r.reference) || ledgerState(r,g,now)==='conflict';
      const id=link.data()?.id;
      const row=id?(await tx.get(order(db,id))).data():null;
      const problemRef=ref(db,'Gaps',key('bank_review',p.event));
      const problem=conflict&&!row?await tx.get(problemRef):null;
      if(problem&&!problem.exists){
        tx.create(problemRef,{state:'open',channel:'collector',problem:'verify credit · '+p.reference,at:new Date()});
        audit(tx,db,actor,'unmatched_bank_conflict',problemRef.id,{credit:doc.id});
      }
      if(event.exists&&event.data().reference!==r.reference){
        const first=event.data().reference;
        const original=(await tx.get(index(db,first))).data()?.id;
        tx.update(ledger(db,first),{conflict:true});
        if(original)tx.update(order(db,original),{attention:true,alert:'conflicting_bank_event',updatedAt:new Date()});
      }
      if(!event.exists)tx.create(receiptKey,{reference:p.reference});
      tx.set(doc,{...r,hash,conflict,receivedAt:new Date(now),
        ...(old?.consumedBy?{consumedBy:old.consumedBy}:row?.state==='approved'?{consumedBy:id}:{})});
      const state=conflict?'conflict':ledgerState(r,g,now);
      const disagreement=['checket','manual_bank'].includes(row?.method)&&r.paidMs&&row.bankTime!==r.paidMs;
      if((conflict||disagreement)&&row){
        tx.update(order(db,id),{attention:true,alert:'bank_conflict',updatedAt:new Date()});
      }
      audit(tx,db,actor,'credit_'+state,id||doc.id,{hash,evidence:{...r,conflict}});
      return {state};
    });
  }

  async function receive(actor,p,attach=null){
    const ident=identity(actor,p);
    if(db.online&&!attach){
      insist(actor.uid&&['telegram','whatsapp','imo'].includes(p.platform)&&(!actor.scope||actor.scope===p.platform),'platform_required',400);
      ident.channel=p.platform;ident.route=key(db.online,p.platform,ident.route);ident.mid=key(db.online,p.platform,ident.mid);
    }
    if(actor.scope){ident.route=key('manual',actor.scope,ident.route);ident.mid=key(actor.scope,ident.mid);}
    if(attach){
      insist(actor.uid&&/^dm4_[a-f0-9]{64}$/.test(attach.id));
      const target=(await order(db,attach.id).get()).data();
      insist(target&&(!actor.scope||target.channel===actor.scope)&&target.route,'missing_thread',409);
      ident.route=target.route;ident.channel=target.channel;
      ident.mid=key('staff_fragment',actor.uid,attach.id,p.message);
      ident.digest=key(ident.digest,attach.id);
    }
    const {route,mid,digest}=ident,channel=actor.scope||ident.channel;
    const msg=ref(db,'Messages',mid),thread=ref(db,'Threads',route);
    // Refuse receipt writes, OCR and external calls while disabled.
    const prior=await db.runTransaction(async tx=>{
      await guard(tx,actor);
      return (await tx.get(msg)).exists;
    });
    const fields=prior?null:await part(actor,p,deps);
    const found=await db.runTransaction(async tx=>{
      const g=await guard(tx,actor);
      const [existing,current]=await tx.getAll(msg,thread);
      if(existing.exists){
        const {id,digest:previous}=existing.data();
        if(previous!==digest){
          tx.update(order(db,id),{attention:true,alert:'message_changed',updatedAt:new Date()});
          audit(tx,db,actor,'message_changed',id,{mid,digest});
          return result(id,'review');
        }
        audit(tx,db,actor,'replay',id,{mid});
        return result(id,'resume');
      }
      insist(fields,'missing_message',409);
      const now=Date.now(),prev=current.data()?.open;
      const old=prev?(await tx.get(order(db,prev))).data():null;
      const reuse=collecting(old) && old.createdAt.toMillis()>=g.cutoff && now-old.createdAt.toMillis()<1800000;
      if(attach)insist((!actor.scope||old?.channel===actor.scope)&&reuse&&prev===attach.id&&old.updatedAt.toMillis()===attach.at&&
        (!fields.image||!old.digest)&&(!fields.names.length||!old.names.length)&&
        (!fields.phones.length||!old.phones.length),'thread_changed_or_field_already_present',409);
      const id=reuse?prev:'dm4_'+mid;
      if(actor.uid)p={...p,sentMs:now};
      if(fields.image&&fields.image.cents!==Math.round(g.settings.price*100))fields.flags.push(fields.image.cents==null?'amount_unknown':'amount_review');
      const row=merge(reuse?old:{id,paymentRevision:g.settings.revision,channel,route,names:[],phones:[],flags:[],
        createdAt:new Date(now),...(db.online?{operator:actor.operator||"Administrator"}:{}),createdBy:actor.uid||actor.device},fields,p,now,g.cutoff);
      const refs=[];
      if(row.digest)refs.push(ref(db,'Proofs',row.digest));
      if(ft(row.reference))refs.push(index(db,row.reference));
      const matches=refs.length?await tx.getAll(...refs):[];
      for(const match of matches){
        if(match.exists && match.data().id!==id){
          if(!row.flags.includes('duplicate_evidence'))row.flags.push('duplicate_evidence');
          row.state='review';
          const priorId=match.data().id;
          tx.update(order(db,priorId),{attention:true,alert:'duplicate_evidence',updatedAt:new Date()});
        }
      }
      for(const match of matches)if(!match.exists)tx.create(match.ref,{id,at:new Date(now)});
      if(old&&!reuse && old.state==='incomplete'){
        tx.update(order(db,prev),{state:'review',alert:'match_window_expired',updatedAt:new Date()});
        audit(tx,db,actor,'match_window_expired',prev);
      }
      tx.create(msg,{...ident,id,receivedAt:new Date(),sentMs:p.sentMs||null,fields});
      tx.set(thread,{open:collecting(row)?id:null,last:id});
      tx.set(order(db,id),{...row,search:terms(row),attention:true});
      if(attach)audit(tx,db,actor,'staff_completed_fields',id,{mid,previousMissing:old.missing});
      audit(tx,db,actor,'intake_'+row.state,id,{mid,channel,route,digest,flags:row.flags,missing:row.missing});
      return result(id,row.state);
    });
    return ['resume','unsubmitted'].includes(found.state)?settle(actor,found.id):found;
  }

  async function settle(actor,id){
    const doc=order(db,id);
    const next=await db.runTransaction(async tx=>{
      const g=await guard(tx,actor);
      const row=(await tx.get(doc)).data();
      insist(row&&(!actor.scope||actor.scope===row.channel),'missing_order',404);
      const now=Date.now();
      function review(reason){
        tx.update(doc,{state:'review',alert:reason,updatedAt:new Date()});
        audit(tx,db,actor,'review',id,{reason});
        return result(id,'review');
      }
      if(row.state==='checking')return now-row.updatedAt.toMillis()>300000?
        review('provider_outcome_unknown'):result(id,'checking');
      if(!['unsubmitted','checked'].includes(row.state))return result(id,row.state);
      if(row.alert||row.flags.length||row.missing.length||row.names.length!==1||row.phones.length!==1||
         !row.digest||!row.proofPath||(row.paymentRevision??0)!==g.settings.revision||row.cents!==Math.round(g.settings.price*100)||!ft(row.reference)||
         row.createdAt.toMillis()<g.cutoff||row.first<g.cutoff)return review(row.alert||'incomplete_evidence');
      const claim=paymentClaimRef(db,row.reference);
      const [used,bank,owner,image]=await tx.getAll(claim,await internal.resolve(tx,db,row.reference),
        index(db,row.reference),ref(db,'Proofs',row.digest));
      if(used.exists||owner.data()?.id!==id||image.data()?.id!==id)return review('already_used');
      const other=await tx.get(db.collection('ticketRequests').where('reference','==',row.reference).limit(1));
      if(!other.empty)return review('other_request');
      const sms=bank.data(),status=ledgerState(sms,g,now);
      if(status==='conflict'||sms&&(sms.reference!==row.reference||sms.consumedBy&&sms.consumedBy!==id))return review('sms_conflict');
      // A sender debit is never evidence for a different receiver reference.
      // Do not infer links by date/amount or spend a provider call on it.
      if(row.debit&&status!=='confirmed')return review('sender_receiver_reconciliation');
      let method='sms',bankTime=sms?.paidMs||null;
      if(row.state==='checked'){
        const proof=(await tx.get(ref(db,'Evidence',id))).data();
        if(!proof || proof.fingerprint!==key(row.digest,row.reference,binding(g.receiver,g.settings),g.cutoff) ||
           now-proof.atMs>300000 || !official(proof.verification,row,g,now))
          return review('checket_unresolved');
        method='checket';
        bankTime=Date.parse(proof.verification.transactionDate);
        if(sms?.paidMs&&sms.paidMs!==bankTime)return review('bank_time_conflict');
      }else if(status!=='confirmed'){
        // The permanent marker is committed before the first and only provider attempt.
        tx.create(ref(db,'Attempts',key(row.reference)),{id,at:new Date(now)});
        tx.update(doc,{state:'checking',updatedAt:new Date(now)});
        audit(tx,db,actor,'fallback_started',id,{status});
        return {state:'call',row,settings:g.settings,fingerprint:key(row.digest,row.reference,binding(g.receiver,g.settings),g.cutoff)};
      }
      if(sms?.internalReference){
        const locked=await tx.get(paymentClaimRef(db,sms.internalReference));
        if(locked.exists)return review('already_used');
      }
      const approved=await issue(tx,db,actor,g,db.online&&sms?.internalReference?{...row,internalReference:sms.internalReference}:row,claim,method);
      if(sms?.internalReference)internal.reserved(tx,db,sms.internalReference,id,'dm4:'+method,'yoas');
      tx.update(doc,{...approved,...(sms?.internalReference?{internalReference:sms.internalReference}:{}),bankTime,receiverReference:sms?.reference||null,attention:false});
      if(bank.exists)tx.update(bank.ref,{consumedBy:id});
      return result(id,'approved');
    },{maxAttempts:12});
    if(next.state!=='call')return next;
    let verification=null;
    try{
      const receiptFile=await (deps.read||readFinalReceipt)({...next.row,lotteryId:db.online||ID});
      insist(sha(receiptFile.buffer)===next.row.digest,'proof_changed',409);
      verification=await (deps.verify||verifyCheckEtPayment)({bank:'cbe',accountNumber:next.settings.account.number,
        expectedAmount:next.settings.price,receiptFile});
    }catch{/* An uncertain or failed call is never automatically repeated. */}
    await db.runTransaction(async tx=>{
      const current=(await tx.get(doc)).data();
      tx.create(ref(db,'Evidence',id),{verification:verification?JSON.parse(JSON.stringify(verification)):null,
        atMs:Date.now(),fingerprint:next.fingerprint});
      if(current.state==='checking')tx.update(doc,{state:'checked',updatedAt:new Date()});
      audit(tx,db,actor,'fallback_finished',id,{returned:!!verification});
    });
    return settle(actor,id);
  }
  return {receive,credit,settle};
}
module.exports={service,order,ledger};
