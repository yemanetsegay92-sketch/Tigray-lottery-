'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {open,assert}=require('./db.cjs');
const refs={whatsapp:'FT263194G9Q5',imo:'FT263194G9Q6',telegram:'FT263194G9Q7',manual:'FT263194G9Q8'};
const channels=['telegram','whatsapp','imo','collector'];
const card=ch=>{assert(Object.hasOwn(refs,ch));return fs.readFileSync(path.join(__dirname,'cards',ch+'.png'));};
const fixture={bank:'CBE',number:'1000000094321',holderName:'FICTIONAL DEMO'};
const pending='dm4Orders';
const nonce=()=>crypto.randomBytes(16).toString('hex');
function system(root,mode){
  const db=open(root,mode);
  const demo=mode==='practice';
  const read=()=>db.read('settings','receiver');
  const config=(number,holder)=>{
    assert(!read()&&typeof number==='string'&&/^\d{13}$/.test(number)&&!number.endsWith('8013')&&
      typeof holder==='string'&&/^[\p{L}][\p{L} .'-]{2,90}$/u.test(holder)&&
      (demo||number!==fixture.number),'Use your authorized personal receiver only');
    db.write('settings','receiver',{account:{bank:'CBE',number,holderName:holder.toUpperCase()},
      cutoff:Math.floor(Date.now()/60000)*60000-60000});
    init();
  };
  const queue='work',raw='proof',gaps='alerts';
  let P,svc,ready=false;
  const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
  const proofKey=()=>db.h('personal-collector-v1');
  function init(){
    const {account,cutoff}=read();
    P=require('./policy.cjs')(db,account,mode,cutoff);
    const {service}=require('./domain/service.cjs')(P);
    const known=demo?digest(card('manual')):null;
    svc=service(db,{
      env:{LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true'},
      store:async(b,v)=>{
        assert(b.length<=430080&&v.proofMime!=='application/pdf'&&digest(b)===v.digest);
        db.write(raw,v.digest,{at:Date.now(),bytes:b.toString('base64')});
      },
      read:async row=>({buffer:Buffer.from(db.read(raw,row.digest).bytes,'base64')}),
      // Only the bundled manual practice card has a simulated provider. For
      // everything else wait for a complete ledger credit. No HTTP fallback.
      canVerify:row=>demo&&row.digest===known&&row.reference===refs.manual,
      verify:async({receiptFile,accountNumber,expectedAmount})=>{
        assert(demo&&digest(receiptFile.buffer)===known&&accountNumber===fixture.number&&expectedAmount===10);
        return {verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',currency:'ETB',
          status:'completed',amount:10,receiverName:fixture.holderName,reportedTransactionNumber:refs.manual,
          transactionDate:new Date().toISOString(),providerDuplicate:false,providerCbeAccountCheck:true,
          strictReceiverMatchRequested:true,providerReceiverCheck:'match',providerCheckStatus:'pass',
          providerAmountCheck:'match',receiverAccountStatus:'exact_match'};
      }
    });
    ready=true;
  }
  if(read())init();else if(demo)config(fixture.number,fixture.holderName);
  const gap=(id,row)=>db.write(gaps,id,{...row,at:Date.now()});
  function enqueue(channel,p){
    assert(ready&&[...channels,'manual'].includes(channel));
    const id=db.h(JSON.stringify([channel,p]));
    if(!db.read(queue,id)){
      assert(db.list(queue).length<500,'Local backlog full');
      db.write(queue,id,{channel,p,at:Date.now()});
    }
  }
  async function settle(ft){
    const match=db.read('dm4References',P.key(ft));
    const row=match&&db.read(pending,match.id);
    if(row?.state==='unsubmitted')await svc.settle(P.actor('collector'),row.id);
  }
  async function apply({channel,p,at,id}){
    if(p.op==='gap'||p.op==='message'&&Date.now()-at>86400000){
      gap(db.h(channel+'|'+(p.message||id)),{channel,problem:p.problem||'missed',count:p.count,position:p.position});
      return;
    }
    if(channel==='collector'){
      assert(p.op==='credit'&&P.ft(p.reference)&&p.tail===read().account.number.slice(-4));
      const r={event:p.event,reference:p.reference,cents:p.cents,currency:p.currency,tail:p.tail,
        state:'pending',conflict:p.conflict===true};
      if(p.envelope){
        const b=Buffer.from(p.envelope,'base64'),dec=crypto.createDecipheriv('aes-256-gcm',Buffer.from(proofKey(),'hex'),b.subarray(0,12));
        dec.setAAD(Buffer.from(JSON.stringify([p.reference,p.cents,p.tail])));
        dec.setAuthTag(b.subarray(-16));
        const v=JSON.parse(Buffer.concat([dec.update(b.subarray(12,-16)),dec.final()]));
        Object.assign(r,{receiver:v.receiver,holder:v.holder,paidMs:v.paidMs,bankReceipt:v.complete===true,
          state:v.complete?'completed':'receipt',conflict:r.conflict||!!v.conflict});
      }
      await svc.credit(P.actor(channel),r);
      await settle(r.reference);
      return;
    }
    assert(p.op==='message');
    const result=await svc.receive(P.actor(channel),p,p.attach||null);
    if(p.route)db.write('origins',result.id,{route:p.route,channel,stable:p.stable===true});
    return result;
  }
  async function recover(){
    if(!ready)return;
    for(const x of db.list(raw))if(Date.now()-x.at>=86400000)db.remove(raw,x.id);
    for(const row of db.list(pending)){
      if(['unsubmitted','checked','checking'].includes(row.state))await svc.settle(P.actor('manual'),row.id);
    }
  }
  let working=false;
  async function drain(){
    if(!ready||working)return;
    working=true;
    try{
      for(;;){
        const batch=db.list(queue);
        const job=batch.find(j=>j.channel==='collector')||batch[0];if(!job)break;
        try{await apply(job);}
        catch(e){gap(job.id,{channel:job.channel,problem:e.message==='thread_changed_or_field_already_present'?'thread changed':'unsubmitted · verify source'});}
        db.remove(queue,job.id);
      }
    }finally{working=false;}
  }
  async function seed(){
    assert(demo);
    for(const [ch,reference] of Object.entries(refs)){
      if(ch==='manual')continue;
      if(!db.read('dm4Credits',P.key(reference)))await svc.credit(P.actor('collector'),{
        reference,event:P.key('practice',reference),cents:1000,currency:'ETB',tail:fixture.number.slice(-4),
        state:'completed',receiver:fixture.number,holder:fixture.holderName,paidMs:Date.now(),bankReceipt:true});
    }
  }
  function orders(){
    return db.list(pending).reverse().map(r=>{
      const original=db.read('origins',r.id),approved=r.state==='approved';
      const draft=approved&&!r.alert?'TEST ONLY — YOAS-Test-Round-4\nName — '+r.names[0]+
        '\nAmount — 10 ETB\nTicket — TEST-'+r.ticket+'\nFictional ticket. No payment processed.':'';
      return {id:r.id,channel:r.channel,state:r.state,at:r.updatedAt.toMillis(),name:r.names.join(' / '),
        phone:r.phones.map(p=>'******'+p.slice(-4)).join(' / '),ticket:r.ticket,method:r.method,
        notes:[r.alert,...r.flags,...r.missing.map(x=>'missing '+x),
          r.state==='unsubmitted'?'waiting for ledger · paid fallback off':''].filter(Boolean).join(' · '),
        draft,route:original?.route,stable:original?.stable};
    });
  }
  return {mode,db,seed,config,enqueue,recover,drain,orders,proofKey,ready:()=>ready,busy:()=>working,
    tail:()=>read()?.account.number.slice(-4),close:()=>db.close(),
    counts:()=>({claims:db.list('paymentClaims').length,tickets:db.list('tickets').length,
      credits:db.list('dm4Credits').length,queued:db.list(queue).length}),
    gaps:()=>db.list(gaps).reverse(),nonce,refs};
}
module.exports={system,refs,channels,card,nonce};
