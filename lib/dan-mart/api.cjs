'use strict';
const paired=require('./workstations.cjs');
const {lookup,terms}=require('./search.cjs');
const {verifyStaff}=require('./auth.cjs');
const {ID,channels,key,control,ref,insist,authorize,deviceActor,audit,gate}=require('./policy.cjs');
const {service,order}=require('./service.cjs');
const {readFinalReceipt}=require('../checket-private-receipt');
const statuses=['incomplete','unsubmitted','checking','checked','review','approved','rejected'];
const issueTypes=['unread','media','disconnect','gap','unsubmitted','identity','v2_pending'];
async function signal(db,actor,p){
  const channel=actor.uid?p.source:actor.channel;
  insist(channels.includes(channel));
  const heartbeat=p.op==='heartbeat';
  insist(!heartbeat||!actor.uid);
  if(!heartbeat)insist(issueTypes.includes(p.problem)&&/^[a-zA-Z0-9_-]{1,160}$/.test(p.message),'signal',400);
  const unread=!actor.uid&&p.problem==='unread'&&['whatsapp','imo'].includes(channel);
  if(unread)insist(/^[a-f0-9]{64}$/.test(p.route)&&Number.isInteger(p.count)&&p.count>0&&p.count<=9999&&
    Number.isInteger(p.position)&&p.position>0&&p.position<10000,'invalid_badge',400);
  const thread=unread?key(channel,actor.account,p.route):null;
  const id=heartbeat?channel:key(channel,p.problem,unread?thread:p.message,actor.uid||actor.account);
  const doc=ref(db,heartbeat?'Sources':'Gaps',id);
  return db.runTransaction(async tx=>{
    authorize((await tx.get(control(db))).data(),actor);
    const old=(await tx.get(doc)).data();
    if(heartbeat){
      if(old?.online&&(p.online!==true||Date.now()-old.at.toMillis()>120000)){
        const gap=ref(db,'Gaps',key('connection_lost',channel,old.at.toMillis()));
        tx.create(gap,{channel,problem:'disconnect',state:'open',at:new Date()});
        audit(tx,db,actor,'connection_gap',gap.id,{channel,since:old.at});
      }
      const unread=Number.isSafeInteger(p.unread)&&p.unread>=0?Math.min(9999,p.unread):null;
      const receiver=channel==='collector'&&/^[a-f0-9]{64}$/.test(p.accountHash)&&/^\d{4}$/.test(p.tail)?{accountHash:p.accountHash,tail:p.tail}:{};
      tx.set(doc,{channel,unread,...receiver,backlog:Number.isSafeInteger(p.backlog)?Math.max(0,p.backlog):0,at:new Date(),online:p.online===true});
      if(old?.online!==p.online || old?.unread!==unread)
        audit(tx,db,actor,'source_status',id,{unread,online:p.online===true});
    }else if(unread){
      const episode=key(p.message);
      if(old?.episode===episode&&(old.state==='resolved'||old.count===p.count))return {state:'recorded'};
      const row={channel,problem:'unread',thread:thread.slice(0,12),count:p.count,episode,
        stable:p.stable===true,position:p.position,state:'open',at:new Date()};
      tx.set(doc,row);
      audit(tx,db,actor,'unread_conversation',id,row);
    }else if(!old){
      tx.create(doc,{channel,problem:p.problem,state:'open',at:new Date()});
      audit(tx,db,actor,'gap',id,{channel,problem:p.problem});
    }
    return {state:'recorded'};
  });
}
async function dashboard(db,role,p,actor){
  const filter=p.filter||'all';
  insist(['all','attention',...statuses].includes(filter),'filter',400);
  const scoped=q=>actor.scope?q.where('channel','==',actor.scope):q;
  const counts=scoped(db.collection('dm4Orders'));
  let query=filter==='all'?(actor.scope?counts:counts.orderBy('updatedAt','desc')):
    filter==='attention'?counts.where('attention','==',true):counts.where('state','==',filter);
  if(p.search){
    if(actor.workstation)insist(!/^(?:FT|YOAS-)/i.test(String(p.search).trim().normalize('NFKC')),'use_customer_or_ticket',400);
    insist(filter==='all','use_all_for_search',400);
    query=db.collection('dm4Orders').where('search','array-contains',lookup(p.search,actor.scope));
  }
  if(p.after){
    insist(/^dm4_[a-f0-9]{64}$/.test(p.after));
    const cursor=await order(db,p.after).get();
    insist(cursor.exists&&(!actor.scope||cursor.data().channel===actor.scope));
    query=query.startAfter(cursor);
  }
  let alerts=scoped(db.collection('dm4Gaps')).where('state','==','open');
  if(p.gapAfter){
    insist(/^[a-f0-9]{64}$/.test(p.gapAfter));
    const cursor=await ref(db,'Gaps',p.gapAfter).get();
    insist(cursor.exists&&(!actor.scope||cursor.data().channel===actor.scope));alerts=alerts.startAfter(cursor);
  }
  const [orders,sources,gaps,enabled,totals]=await Promise.all([query.limit(101).get(),
    db.collection('dm4Sources').get(),alerts.limit(101).get(),
    db.runTransaction(tx=>gate(tx,db,actor,process.env)).then(()=>true,()=>false),
    Promise.all([...statuses,'attention'].map(async s=>[s,(await (s==='attention'?
      counts.where('attention','==',true):counts.where('state','==',s)).count().get()).data().count]))]);
  const rows=orders.docs.slice(0,100).map(d=>{
    insist(!actor.scope||d.data().channel===actor.scope);
    const v=d.data();
    return {id:d.id,channel:v.channel,route:v.route.slice(0,12),names:v.names,phones:v.phones,
      flags:v.flags,missing:v.missing,alert:v.alert||'',ticket:v.ticket||'',state:v.state,
      ...(actor.workstation?{hasProof:false}:{amount:v.cents??null,hasProof:!!v.proofPath,internalReference:v.internalReference||'',reference:v.senderReference||(v.internalReference?'':v.reference)||'',receiverReference:v.receiverReference||'',method:v.method||''}),
      at:v.updatedAt.toMillis()};
  });
  const cfg=(await control(db).get()).data();
  const {price,revision}=require('./policy.cjs').payment(cfg);
  return {price,paymentRevision:revision,role,...(role==='administrator'?{canLaunch:(!cfg.managed||cfg.releaseHash===process.env.DM4_RELEASE_SHA256)&&require('./launch.cjs').armed(process.env),running:(await control(db).get()).data()?.active===true}:{}),...(actor.workstation?{workstation:actor.workstation,operator:actor.operator}:{}),scope:actor.scope||'admin',enabled,totals:Object.fromEntries(totals),
    rows,after:orders.size>100?orders.docs[99].id:null,gapAfter:gaps.size>100?gaps.docs[99].id:null,
    gaps:gaps.docs.slice(0,100).map(d=>({id:d.id,...(actor.workstation?Object.fromEntries(['channel','problem','thread','count','position','stable'].map(k=>[k,d.data()[k]])):d.data()),at:d.data().at.toMillis()})),
    sources:(db.online?['collector']:channels).filter(c=>!actor.scope||actor.scope===c).map(channel=>{
      const data=sources.docs.find(d=>d.id===channel)?.data();
      return {channel,at:data?.at.toMillis()||0,unread:data?.unread??null,online:data?.online===true};
    })};
}
async function decide(db,actor,p){
  insist(['resolve-gap','reject','acknowledge'].includes(p.op)&&
    (p.op==='resolve-gap'?/^[a-f0-9]{64}$/:/^dm4_[a-f0-9]{64}$/).test(p.id));
  insist(typeof p.note==='string'&&p.note.trim().length>=5&&p.note.length<=300,'review_note',400);
  const doc=p.op==='resolve-gap'?ref(db,'Gaps',p.id):order(db,p.id);
  return db.runTransaction(async tx=>{
    const [config,snap]=await tx.getAll(control(db),doc);
    insist(authorize(config.data(),actor)==='administrator');
    const row=snap.data();
    insist(row && (row.updatedAt||row.at).toMillis()===p.at,'refresh_review',409);
    if(p.op==='resolve-gap'){
      insist(row.state==='open');
      tx.update(doc,{state:'resolved',updatedAt:new Date()});
    }else if(p.op==='reject'){
      insist(['incomplete','review','unsubmitted'].includes(row.state));
      tx.update(doc,{state:'rejected',updatedAt:new Date(),alert:'',attention:false});
    }else{
      insist(['approved','rejected'].includes(row.state)&&row.alert);
      tx.update(doc,{alert:'',attention:false,updatedAt:new Date()});
    }
    audit(tx,db,actor,p.op,p.id,{note:p.note.trim(),previous:row.state,alert:row.alert||''});
    return {state:'recorded'};
  });
}
async function dispatch(db,actor,p,deps){
  const cfg=(await control(db).get()).data();
  const station=require('./stations.cjs');
  if(actor.workstation)insist(paired.methods.includes(p.op));
  if(actor.uid&&paired.management.includes(p.op))return paired.manage(db,actor,p);
  if(actor.uid&&p.op==='diagnostics')return station.management(db,actor,p);
  const role=authorize(cfg,actor);
  if(actor.uid){
    if(!actor.workstation)actor={uid:actor.uid,...(role==='employee'?{scope:cfg.assignments[actor.uid]}:{})};
    insist(!actor.scope||(!p.channel||p.channel===actor.scope)&&(!p.source||p.source===actor.scope));
    if(actor.workstation&&p.op==='status'){
      const signal=await ref(db,'Signals',actor.scope).get();
      authorize((await control(db).get()).data(),actor);
      return {revision:signal.data()?.revision||''};
    }
    if([...require('./employees.cjs').ops,'grant-support','revoke-support'].includes(p.op))
      return station.management(db,actor,p,deps?.tenant);
    if(['draft','correct'].includes(p.op)){
      const response=await station.actions(db,actor,p,deps);
      return response.state==='unsubmitted'?service(db,deps).settle(actor,p.id):response;
    }
    if(['list','bank-review','history-report'].includes(p.op)){
      insist(p.op==='list'||role==='administrator');
      await db.runTransaction(async tx=>{
        if(role==='administrator'&&p.op==='list')tx.set(ref(db,'Presence','pc1'),{uid:actor.uid,seen:Date.now()});
        audit(tx,db,actor,'access_'+p.op,ID,{scope:actor.scope||'admin'});
      });
    }
  }
  const worker=service(db,deps);
  if(['gap','heartbeat'].includes(p.op))return signal(db,actor,p);
  if(!actor.uid){
    if(p.op==='credit')return worker.credit(actor,p);
    insist(p.op==='message'&&actor.channel!=='collector');
    return worker.receive(actor,p);
  }
  if(p.op==='list'){
    const result=await dashboard(db,role,p,actor);
    insist(authorize((await control(db).get()).data(),actor)===role);
    return result;
  }
  if(p.op==='complete'){
    insist(typeof p.text==='string'&&(p.text.trim()||p.bytes),'missing_fields',400);
    return worker.receive(actor,{text:p.text,bytes:p.bytes,message:p.message},{id:p.id,at:p.at});
  }
  if(p.op==='manual'){
    insist(typeof p.text==='string'&&p.text.trim()&&p.bytes,'manual_fields',400);
    return worker.receive(actor,{text:p.text,bytes:p.bytes,message:p.message,platform:p.platform});
  }
  if(p.op==='proof'){
    insist(/^dm4_[a-f0-9]{64}$/.test(p.id));
    const row=(await order(db,p.id).get()).data();
    insist(row?.proofPath&&(!actor.scope||row.channel===actor.scope));
    const file=await readFinalReceipt({...row,lotteryId:db.online||ID});
    await db.runTransaction(async tx=>{
      authorize((await tx.get(control(db))).data(),actor);
      audit(tx,db,actor,'proof_view',p.id);
    });
    return {mime:file.mime,bytes:file.buffer.toString('base64')};
  }
  insist(role==='administrator');
  if(p.op==='attach-ft')return require('./internal-credit.cjs').attach(db,actor,p,deps?.env);
  if(['accept-installation','pause-sales'].includes(p.op))return require('./launch.cjs').launch(db,actor,p,deps?.env);
  if(['match-bank','approve-bank'].includes(p.op))return require('./bank-review.cjs').reviewPayment(db,actor,p,deps);
  if(['activity','ledger','final-draw'].includes(p.op))return require('./oversight.cjs').oversight(db,actor,p,deps?.env);
  if(p.op==='history-import')return require('./history.cjs').importRows(db,actor,p.rows);
  if(p.op==='bank-review'){
    const [senders,credits]=await Promise.all([
      db.collection('dm4Orders').where('state','==','review').limit(100).get(),
      db.collection('dm4Credits').orderBy('receivedAt','desc').limit(100).get()]);
    return {senders:senders.docs.map(d=>d.data()).filter(r=>r.senderReference||r.reference)
        .map(r=>({reference:r.senderReference||r.reference,cents:r.cents??null,state:r.alert||r.flags.join(', ')||'review'})),
      credits:credits.docs.map(d=>d.data()).filter(r=>!r.consumedBy||r.conflict)
        .map(r=>({reference:r.receiverReference||'',internalReference:r.internalReference||'',cents:r.cents,state:r.conflict?'conflict':r.state}))};
  }
  if(p.op==='history-report'){
    // Use the same tickets registry that governs allocation and draw eligibility.
    let q=db.collection('dm4Tickets');
    if(p.search)q=q.where('search','array-contains',lookup(p.search));
    const whole=q;
    if(p.after){
      insist(/^dan-mart-round-4_\d{1,128}$/.test(p.after));
      const cursor=await db.collection('dm4Tickets').doc(p.after).get();
      insist(cursor.exists&&cursor.data().lotteryId===(db.online||ID));
      q=q.startAfter(cursor);
    }
    const docs=(await q.limit(101).get()).docs;
    const visible=docs.slice(0,100);
    const requests=visible.length?await db.getAll(...visible.map(d=>db.collection('dm4Sales').doc(d.data().requestId))):[];
    const rows=visible.map((d,i)=>{const v=d.data(),sale=requests[i].data();
      insist(v.lotteryId===(db.online||ID));
      insist(sale?.lotteryId===(db.online||ID),'invalid_sale',409);
      return {ticket:v.label,source:v.source||'new',channel:sale.source,method:sale.verificationMethod,name:sale.name,phone:sale.phone,
      reference:sale.originalCustomerReference||sale.reference||'',price:sale.price,
      date:v.saleDate||new Date(v.assignedAt.toMillis()+10800000).toISOString().slice(0,10),by:v.importedBy||v.assignedBy,
      importedAt:v.importedAt?.toDate().toISOString()||'',eligible:sale.status==='approved'&&v.drawEligible!==false};});
    const total=(await whole.count().get()).data().count;
    return {rows,total,after:docs.length>100?docs[99].id:null};
  }
  if(p.op==='resume'){
    insist(/^dm4_[a-f0-9]{64}$/.test(p.id));
    return worker.settle(actor,p.id);
  }
  return decide(db,actor,p);
}
async function handle(db,auth,token,body,res){
  try{
    insist(body.lotteryId===ID&&body.payload&&typeof body.payload==='object','wrong_scope',400);
    const cfg=(await control(db).get()).data();
    insist(cfg,'not_installed',423);
    let actor,tenant;
    if(token){
      const {caller,auth:verifiedTenant}=await verifyStaff(db,auth,token);
      insist(!cfg.tenantId||cfg.tenantId===caller.firebase.tenant);
      insist(caller.uid===cfg.administrator||caller.uid===cfg.support&&body.payload.op==='diagnostics');
      insist(!require('./employees.cjs').ops.includes(body.payload.op),'use_workstation_pairing');
      actor={uid:caller.uid};tenant=verifiedTenant;
    }else if(body.operatorStation===true){
      actor=await paired.authenticate(db,body);
      if(actor.paired)return res.status(200).json({ok:true,paired:true});
    }else actor=deviceActor(cfg,body);
    let value;
    try{value=await dispatch(db,actor,body.payload,{tenant});}
    catch(err){
      if(actor.uid)await db.runTransaction(async tx=>audit(tx,db,actor,'access_refused',ID,{operation:String(body.payload.op||'').slice(0,48)}));
      throw err;
    }
    return res.status(200).json({ok:true,...value});
  }catch(e){
    const status=[400,401,403,404,409,423,503].includes(e.statusCode)?e.statusCode:503;
    return res.status(status).json({ok:false,error:e.safeCode||'staff_workflow_unavailable'});
  }
}
module.exports={handle,dispatch};
