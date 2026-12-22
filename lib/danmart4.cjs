'use strict';
const numbers=require('./danmart4-numbers.cjs');
const crypto=require('node:crypto');
const {FieldValue}=require('firebase-admin/firestore');
const {insist,sha,ft,validated}=require('./dan-mart/policy.cjs');
const {activationRef,globallyEnabled,enabledFor,configuredCbe}=require('./cbe-auto-activation');
const {evaluateAutoPayment}=require('./cbe-auto-eligibility');
const {isAfterCutover}=require('./cbe-auto-cutover');
const {paymentClaimRef,createPaymentClaim,normalizePaymentReference}=require('./payment-claims');
const {validSignature}=require('./checket-private-receipt');
const {checkSavedEvidence}=require('./cbe-verification-evidence');

const {terms}=require('./dan-mart/search.cjs');
const ID='danmart4',NAME='Dan Mart Round 4',PRICE=2500;
const lot=db=>db.collection('lotteries').doc(ID),cfg=db=>activationRef(db,ID);
const request=(db,id)=>db.collection('ticketRequests').doc(id);
const queue=(db,id)=>db.collection('autoPaymentQueue').doc(id);
const now=()=>FieldValue.serverTimestamp();
const day=ms=>new Date(ms+10800000).toISOString().slice(0,10);
const admin=a=>a.role==='administrator'||a.role==='generalAdmin';
const released=env=>env.DANMART4_LIVE==='true'&&env.LOTTERY_CBE_RECEIPT_OCR_ENABLED==='true'&&globallyEnabled(env);
const code=s=>sha(ID+'|'+s);
function audit(tx,db,actor,action,fields={}){
 tx.create(db.collection('auditLogs').doc(),{lotteryId:ID,action,adminId:actor.uid,createdAt:now(),...fields});
}
function access(c,a){
 insist(c?.register===ID&&a?.uid,'staff_login_required',403);
 if(a.role==='generalAdmin')return;
 if(a.role==='administrator')insist(a.tenant===c.tenant&&a.uid===c.administrator);
 else insist(a.role==='employee'&&c.employees?.[code(a.uid)]?.id===a.uid,'employee_not_authorized');
}
function range(start,end){
 insist([start,end].every(x=>typeof x==='string'&&/^\d{1,6}$/.test(x))&&+start>=1&&+end>=+start,'invalid_ticket_range',400);
 return {min:+start,max:+end,digits:6};
}
// The normal catalogue is publicly readable. Only the private activation record
// contains the receiving account, identities and server-side sales permission.
// Only the new code understands intake-only mode. Old deployments see sales off.
const preparing=c=>c?.enabled===false&&c?.preparing===true;
const canIssue=c=>c?.enabled===true&&!!c.series&&c.confirmedSeries===c.series;
const verificationConfig=c=>preparing(c)?{...c,enabled:true}:c;
function effective(l,c,env=process.env){
 const live=c?.register===ID&&(preparing(c)||canIssue(c))&&released(env)&&l?.status==='hidden'&&l.publicSubmissions===false&&
  l.price===PRICE&&l.approvalMode==='automatic'&&l.allocation==='random_without_replacement'&&!l.cleanupInProgress&&
  l.creationCutoff?.isEqual?.(c.cutoff)&&c.holder==='DAN MART'&&Number.isSafeInteger(c.remaining)&&c.remaining>0&&
  c.min===l.min&&c.max===l.max&&c.digits===l.digits;
 return {...l,status:live?'active':'hidden',paymentAccounts:c?[{bank:'CBE',number:c.account,holderName:c.holder}]:[]};
}
function active(l,c,env){
 const current=effective(l,c,env);
 insist(enabledFor(current,verificationConfig(c),env),'paused_or_sold_out',423);
 return current;
}
async function create(db,actor,{number,tenant,administrator}){
 insist(actor.role==='generalAdmin'&&tenant&&administrator);
 const {account}=validated(number,'DAN MART',PRICE,1);
 await db.runTransaction(async tx=>{
  const [existing,control,who]=await tx.getAll(lot(db),cfg(db),db.collection('users').doc(actor.uid));
  insist(who.data()?.role==='generalAdmin');
  insist(!existing.exists&&!control.exists,'already_created',409);
  for(const name of ['tickets','ticketRequests'])insist((await tx.get(db.collection(name).where('lotteryId','==',ID).limit(1))).empty,'existing_records',409);
  tx.create(lot(db),{name:NAME,status:'hidden',publicSubmissions:false,allocation:'random_without_replacement',
    createdAt:now(),price:PRICE,approvalMode:'automatic',paymentAccounts:[],adminIds:[],min:1,max:999999,digits:6,nextTicketNumber:1});
  tx.create(cfg(db),{version:1,register:ID,enabled:false,tenant,administrator,employees:{},sold:0,min:1,max:999999,digits:6,remaining:999999,series:crypto.randomUUID(),
    ranges:[{min:1,max:999999,digits:6,sold:0}],holder:account.holderName,...configuredCbe({paymentAccounts:[account]})});
  audit(tx,db,actor,'createDanMart4',{administrator});
 });
 await pinCutoff(db);
}
async function configure(db,a,p,env=process.env){
 insist(admin(a));
 await db.runTransaction(async tx=>{
  const [cs,ls]=await tx.getAll(cfg(db),lot(db)),c=cs.data(),l=ls.data();
  access(c,a);
  const changes={};
  if(p.op==='employee'){
   const {id,name,remove}=p;
   insist(typeof id==='string'&&/^(telegram:\d{1,16}|web:[\w-]{1,128})$/.test(id),'invalid_employee_identity',400);
   const employees={...c.employees};
   if(remove===true)delete employees[code(id)];
   else{
    insist(typeof name==='string'&&name.trim().length>=2&&name.length<=80,'employee_name_required',400);
    employees[code(id)]={id,name:name.trim()};
   }
   tx.update(cfg(db),{employees});Object.assign(changes,{employee:id,removed:remove===true});
  }else if(p.op==='range'){
   insist(!c.enabled&&p.confirmed===true,'pause_and_confirm_unused_range',409);
   const r=range(p.start,p.end);
   const used=c.ranges.filter(x=>x.sold>0);
   insist(used.every(x=>x.min>r.max||x.max<r.min),'overlapping_issued_range',409);
   tx.update(cfg(db),{...r,ranges:[...used,{...r,sold:0}],remaining:r.max-r.min+1,series:crypto.randomUUID()});
   tx.update(lot(db),{...r,nextTicketNumber:r.min});
   Object.assign(changes,r);
  }else if(p.op==='prepare'){
   insist(a.role==='generalAdmin'&&!c.enabled&&p.confirmed===true&&p.series===c.series);
   active(l,{...c,preparing:true},env);
   tx.update(cfg(db),{preparing:true,preparedAt:now(),preparedBy:a.uid});
  }else if(p.op==='start'){
   insist(a.role==='generalAdmin'&&p.confirm===ID&&p.confirmed===true&&p.number===c.account&&p.series===c.series&&c.series&&!c.enabled,'confirm_receiver_and_range',403);
   active(l,{...c,preparing:false,enabled:true,confirmedSeries:c.series},env);
   tx.update(cfg(db),{enabled:true,preparing:false,confirmedSeries:c.series,activatedAt:now(),activatedBy:a.uid});
  }else{
   insist(p.op==='pause');tx.update(cfg(db),{enabled:false,preparing:false,pausedAt:now()});
  }
  audit(tx,db,a,'danmart4_'+p.op,changes);
 });
}
// Firestore commit time can differ from the serverTimestamp transform.
async function pinCutoff(db){
 return db.runTransaction(async tx=>{
  const [ls,cs]=await tx.getAll(lot(db),cfg(db));
  insist(ls.exists&&cs.data()?.register===ID);
  if(cs.data().cutoff){insist(cs.data().cutoff.isEqual(ls.createTime));return}
  insist(!cs.data().enabled&&!ls.data().creationCutoff);
  tx.update(cfg(db),{cutoff:ls.createTime});tx.update(lot(db),{creationCutoff:ls.createTime});
 });
}
// Only a complete instant, including a zone, is bank evidence. Reject rollover dates.
function instant(s){
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(s)||s.endsWith('-00:00'))return NaN;
 const d=new Date(s.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s.slice(0,10))return NaN;
 return Date.parse(s.replace(' ','T'));
}
function bankTime(v,c){
 const t=instant(v?.transactionDate);
 if(!Number.isFinite(t)||!c?.cutoff||t>Date.now())return 'uncertain_bank_time';
 return t<c.cutoff.toMillis()?'before_creation':'eligible';
}
function index(r){
 const values=terms({names:[r.name],phones:[r.phone],ticket:r.ticket,reference:r.reference});
 return values.flatMap(v=>[code(v),code(r.submittedBy+'|'+v)]);
}
function confirmation(r){
 return 'Congratulations!\nYour Dan Mart Round 4 lottery purchase is confirmed.\n\nCustomer Name: '+r.name+
  '\nPhone Number: '+r.phone+'\nTicket Number: '+r.ticket+'\nAmount: '+r.total+' ETB\nStatus: APPROVED\n\nThank you for participating.\nGood luck!';
}
async function submit(db,a,p,deps={}){
 const env=deps.env||process.env;
 const preferred=numbers.preference(p.preferred);
 const name=String(p.name||'').trim(),phone=String(p.phone||'').replace(/[()\s-]/g,'').replace(/^(?:\+?251|00251)/,'0');
 insist(/^[\p{L}][\p{L}\p{M} .’'-]{1,95}$/u.test(name)&&/^0[79]\d{8}$/.test(phone)&&
   typeof p.nonce==='string'&&/^[a-f0-9-]{36}$/.test(p.nonce),'check_customer_details',400);
 insist(typeof p.bytes==='string'&&p.bytes.length<=2800000,'receipt_required',400);
 const bytes=Buffer.from(p.bytes,'base64'),mime=require('./yoas/receipt.cjs').fileType(bytes),type=require('../api/customer/_receipt-upload').TYPES[mime];
 insist(type&&validSignature(bytes,mime)&&bytes.length<=type.max&&bytes.toString('base64')===p.bytes,'invalid_receipt',400);
 const digest=sha(bytes),nonce=code(a.uid+'|'+p.nonce),attempt=lot(db).collection('submissions').doc(nonce);
 const proposed=(0xffffffffffff-Date.now()).toString(16).padStart(12,'0')+nonce.slice(0,28);
 const info={lotteryId:ID,proofPath:'payment-proofs/'+ID+'/'+digest+'.'+type.ext,proofMime:mime,proofBytes:bytes.length,digest};
 const [control,lottery]=await db.getAll(cfg(db),lot(db));access(control.data(),a);active(lottery.data(),control.data(),env);
 await (deps.store||require('./dan-mart/intake.cjs').store)(bytes,info);
 const id=await db.runTransaction(async tx=>{
  const existing=await tx.get(attempt),id=existing.data()?.id||proposed,doc=request(db,id);
  const lock=lot(db).collection('receipts').doc(digest);
  const [cs,ls,old,used]=await tx.getAll(cfg(db),lot(db),doc,lock);
  const c=cs.data();access(c,a);active(ls.data(),c,env);
  if(old.exists){
   const r=old.data();insist(r.submittedBy===a.uid&&r.digest===digest&&r.name===name&&r.phone===phone&&(r.originalPreference||'')===preferred,'submission_changed',409);return id;
  }
  if(preferred&&!used.exists){
   insist(await numbers.available(tx,db,c,preferred),'number_unavailable_choose_another',409);
   tx.create(numbers.hold(db,preferred),{requestId:id,number:+preferred,createdAt:now()});
  }
  const employee=c.employees[code(a.uid)]?.name||a.role;
  const r={...info,name,phone,holdForSelection:preparing(c),preferred,originalPreference:preferred,phoneHash:sha(phone),quantity:1,total:PRICE,price:PRICE,lotteryName:NAME,reference:'',
   submittedBy:a.uid,employee,source:a.uid.startsWith('telegram:')?'telegram':'website',createdAt:now(),
   status:used.exists?'rejected':'pending',reason:used.exists?'duplicate_receipt':''};
  tx.create(attempt,{id});
  tx.create(doc,{...r,dm4Employee:a.uid,dm4Search:index(r)});
  if(!used.exists){
   tx.create(lock,{id});tx.create(queue(db,id),{state:'pending',lotteryId:ID,requestId:id,attempts:0,createdAt:now(),nextAttemptAt:new Date(0)});
  }
  audit(tx,db,a,'danmart4_submission',{requestId:id,employee,status:r.status});return id;
 });
 await require('./cbe-auto-worker').runQueueItem(db,id,{env,verify:deps.verify,readReceipt:deps.readReceipt});
 return id;
}
async function finish(db,id,decision,actor=null,env=process.env){
 return db.runTransaction(async tx=>{
  const doc=request(db,id),q=queue(db,id);
  const [cs,ls,rs,qs]=await tx.getAll(cfg(db),lot(db),doc,q);
  const c=cs.data(),r=rs.data(),job=qs.data(),manual=!!actor,by=actor||{uid:'system:checket-cbe'};
  insist(r?.lotteryId===ID&&r.status==='pending'&&r.total===PRICE&&r.quantity===1&&job?.lotteryId===ID,'already_handled',409);
  const lottery=active(ls.data(),c,env);
  const resume=manual&&decision.op==='choose';
  const originalHold=await numbers.owned(tx,db,r.preferred,id);
  if(resume){
   access(c,actor);
   insist(canIssue(c)&&job.state==='awaiting_number'&&(admin(actor)||actor.uid===r.submittedBy),'selection_not_allowed',403);
   insist(typeof decision.preferred==='string','select_number_or_random',400);
  }else if(manual){
   access(c,actor);insist(admin(actor)&&job.state==='manual_review'&&typeof decision.note==='string'&&decision.note.trim().length>=8&&decision.note.length<400,'review_required',409);
  }else insist(job.state==='processing');
  const negative=manual?decision.op==='reject':decision.decision==='reject';
  const v=job.firstCheckEtResult||{},ref=normalizePaymentReference(resume?r.reference:manual?decision.reference:decision.reference||r.receiptExtraction?.reference);
  function reject(reason){
   if(originalHold)tx.delete(originalHold);
   tx.update(doc,{status:'rejected',reason,reviewedAt:now(),reviewedBy:by.uid,...(ft(ref)?{reference:ref,dm4Search:index({...r,reference:ref})}:{})});
   tx.update(q,{state:'rejected',leaseUntil:null,reasonCode:reason});
   audit(tx,db,by,'rejectRequest',{requestId:id,reason,...(manual?{note:decision.note.trim()}:{})});return 'rejected';
  }
  if(negative)return reject(manual?'declined_by_administrator':decision.rejection.code);
  insist(ft(ref)&&(!r.receiptExtraction?.ok||ref===r.receiptExtraction.reference)&&(!v.reportedTransactionNumber||normalizePaymentReference(v.reportedTransactionNumber)===ref),'reference_conflict',409);
  const claim=paymentClaimRef(db,ref);
  const claimed=await tx.get(claim);
  if(resume){
   const proof=r.verifiedPayment,lock=claimed.data();
   insist(lock?.requestId===id&&lock.lotteryId===ID&&lock.normalizedReference===ref&&lock.status==='consumed'&&
    proof?.reference===ref&&proof.digest===r.digest&&proof.receiver===code(c.account+'|'+c.holder)&&
    proof.price===r.total&&proof.bankTime>=c.cutoff.toMillis()&&proof.bankTime<=Date.now(),'verified_payment_conflict',409);
  }else if(claimed.exists)return reject('duplicate');
  if(!resume){
   const others=await tx.get(db.collection('ticketRequests').where('reference','==',ref).limit(3));
   insist(others.docs.every(x=>x.id===id||x.data().status==='rejected'),'other_request',409);
  }
  let paid;
  if(resume)paid=r.verifiedPayment.bankTime;
  else if(manual){
   insist(decision.op==='approve'&&decision.confirmed===true&&decision.account===c.account&&decision.holder===c.holder&&decision.amount===PRICE,'bank_confirmation_required',400);
   paid=instant(decision.paid);
   insist(Number.isFinite(paid)&&paid>=c.cutoff.toMillis()&&paid<=Date.now()&&isAfterCutover(r.createdAt,decision.paid,env)&&
    (!v.transactionDate||(Number.isFinite(instant(v.transactionDate))?paid===instant(v.transactionDate):
      !/^\d{4}-\d\d-\d\d/.test(v.transactionDate)||v.transactionDate.slice(0,10)===day(paid))),'invalid_or_ineligible_bank_time',409);
   insist(!v.providerDuplicate&&!['account_mismatch','receiver_mismatch','duplicate','amount_mismatch'].includes(v.providerCode)&&
    !['mismatch','masked_suffix_mismatch'].includes(v.receiverAccountStatus)&&!['mismatch','fail'].includes(v.providerReceiverCheck)&&
    (!v.maskedReceiverSuffix||c.account.endsWith(v.maskedReceiverSuffix))&&(!v.receiverName||v.receiverName.trim().toUpperCase()===c.holder)&&
    (!v.currency||v.currency==='ETB')&&(v.amount==null||v.amount===PRICE)&&(!v.reportedBank||v.reportedBank==='cbe')&&
    !['failed','reversed','cancelled','refunded'].includes(v.status)&&!['lower','higher','mismatch','fail'].includes(v.providerAmountCheck),'bank_conflict',409);
  }else{
   const saved=checkSavedEvidence(job.verifiedEvidence,id,r,c.account),payment=saved.payment;
   insist(saved.status==='usable'&&saved.fingerprint===decision.immutableGuard?.fingerprint&&payment.providerDuplicate===false&&
    normalizePaymentReference(payment.reportedTransactionNumber)===ref&&bankTime(payment,c)==='eligible'&&isAfterCutover(r.createdAt,payment.transactionDate,env)&&
    evaluateAutoPayment({purchase:r,lottery,verification:payment,duplicate:{claimStatus:'unused'}}).eligible,'invalid_bank_evidence',409);
   paid=instant(payment.transactionDate);
  }
  const preferred=resume?numbers.preference(decision.preferred):r.preferred||'';
  // A request submitted during preparation must never auto-issue after a delayed callback.
  const selection=canIssue(c)&&(resume||!r.holdForSelection)?await numbers.pick(tx,db,c,preferred,id):null;
  const method=resume?r.method:manual?'bank review':'Check.et';
  if(!selection){
   insist(!resume,'number_unavailable_choose_another',409);
   // The bank payment is verified once. Lock the global claim immediately,
   // but count no sale and issue no ticket until a safe number is selected.
   const reason=preparing(c)?'verified_issuance_locked':'verified_choose_another_number';
   createPaymentClaim(tx,claim,{requestId:id,lotteryId:ID,reference:ref,bankCategory:'cbe',createdBy:by.uid,at:now()});
   tx.update(doc,{reference:ref,bankTime:paid,method,reason,verifiedBy:by.uid,verifiedAt:now(),
    verifiedPayment:{reference:ref,digest:r.digest,receiver:code(c.account+'|'+c.holder),price:r.total,bankTime:paid},
    dm4Search:index({...r,reference:ref})});
   tx.update(q,{state:'awaiting_number',reasonCode:reason,leaseUntil:null});
   audit(tx,db,by,'danmart4_verified_awaiting_number',{requestId:id,preferred,reason,note:manual?decision.note.trim():'official_cbe'});
   return 'awaiting_number';
  }
  if(originalHold)tx.delete(originalHold);
  const {n,label,doc:ticket}=selection;
  const ranges=c.ranges.slice();ranges[ranges.length-1].sold++;
  const at=now(),date=day(Date.now());
  tx.create(ticket,{lotteryId:ID,number:n,label,assignedBy:by.uid,assignedAt:at,requestId:id});
  if(!resume)createPaymentClaim(tx,claim,{requestId:id,lotteryId:ID,reference:ref,bankCategory:'cbe',createdBy:by.uid,at});
  tx.update(doc,{status:'approved',ticketNumbers:[n],ticket:label,reference:ref,bankTime:paid,reviewedBy:by.uid,reviewedAt:at,
   dm4Search:index({...r,ticket:label,reference:ref}),method,preferred,reason:''});
  tx.update(cfg(db),{ranges,remaining:c.remaining-1,sold:c.sold+1});
  tx.update(lot(db),{nextTicketNumber:c.max-c.remaining+2});
  tx.update(q,{state:'approved',leaseUntil:null,reasonCode:method==='bank review'?'bank_review':'official_cbe'});
  tx.set(lot(db).collection('daily').doc(code(date+r.submittedBy)),{date,employee:r.employee,submittedBy:r.submittedBy,tickets:FieldValue.increment(1),total:FieldValue.increment(PRICE)},{merge:true});
  audit(tx,db,by,resume?'danmart4_assign_verified':manual?'approveRequest':'approveRequestAutoCBE',{requestId:id,ticketNumbers:[n],bankTime:paid,preferred,reason:resume?'verified_number_selection':manual?decision.note.trim():'official_cbe',submittedBy:r.submittedBy});
  return 'approved';
 },{maxAttempts:15});
}
module.exports={ID,NAME,PRICE,lot,cfg,request,queue,admin,access,index,code,create,pinCutoff,configure,effective,verificationConfig,preparing,canIssue,instant,bankTime,submit,finish,confirmation};
