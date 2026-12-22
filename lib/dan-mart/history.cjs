'use strict';
const {lookup,terms}=require('./search.cjs');
const {ID,payment,sha,key,ref,audit,insist,control,authorize}=require('./policy.cjs');
const {ticketRef}=require('./draw.cjs');
const {paymentClaimRef,normalizePaymentReference,createPaymentClaim}=require('../payment-claims');

function clean(row,i){
  const valid=(v,e)=>insist(v,'row_'+(i+1)+'_'+e,400);
  valid(row&&typeof row.name==='string'&&typeof row.phone==='string'&&
    typeof row.ticket==='string'&&typeof row.saleDate==='string'&&
    (row.reference==null||typeof row.reference==='string'),'invalid_fields');
  const name=row.name.trim(),ticket=row.ticket,phone=row.phone.trim()
    .replace(/[()\s-]/g,'').replace(/^(?:\+?251|00251)/,'0');
  const saleDate=row.saleDate,originalReference=(row.reference||'').trim();
  valid(/^[\p{L}\p{M}][\p{L}\p{M} .'’,-]{0,119}$/u.test(name),'invalid_name');
  valid(/^0[79]\d{8}$/.test(phone),'invalid_mobile');
  valid(/^\d{1,128}$/.test(ticket),'use_digits_as_text');
  valid(!originalReference||/^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,179}$/.test(originalReference),'invalid_reference');
  const reference=normalizePaymentReference(originalReference);
  const at=new Date(saleDate+'T00:00:00+03:00');
  valid(/^\d{4}-\d\d-\d\d$/.test(saleDate)&&Number.isFinite(at.getTime())&&at.getTime()<=Date.now()&&
    new Date(at.getTime()+10800000).toISOString().slice(0,10)===saleDate,'invalid_sale_date');
  return {name,ticket,phone,reference,originalReference,saleDate,at,canonical:ticket.replace(/^0+(?=\d)/,'')};
}

async function importRows(db,actor,rows){
  insist(actor?.uid&&Array.isArray(rows)&&rows.length>0&&rows.length<=50,'invalid_import_batch',400);
  const tickets=new Set(),payments=new Set();
  const items=rows.map((input,i)=>{
    const v=clean(input,i);
    insist(!tickets.has(v.canonical),'row_'+(i+1)+'_duplicate_ticket',409);
    insist(!v.reference||!payments.has(v.reference),'row_'+(i+1)+'_duplicate_payment',409);
    tickets.add(v.canonical);payments.add(v.reference);
    const id='dm4_'+(db.online?key('historical',db.online,v.canonical):key('historical',v.canonical));
    return {...v,id,doc:ticketRef(db,v.ticket),request:db.collection('dm4Sales').doc(id),
      claim:v.reference?paymentClaimRef(db,v.reference):null};
  });
  return db.runTransaction(async tx=>{
    const lottery=db.collection('dm4Lotteries').doc(ID);
    const g=(await tx.get(lottery)).data();
    const cfg=(await tx.get(control(db))).data(),{price:PRICE,revision}=payment(cfg);
    insist(authorize(cfg,actor)==='administrator');
    insist(g&&g.publicSubmissions===false&&g.price===PRICE&&(g.paymentRevision??0)===revision&&g.allocation==='random_without_replacement'&&
      ['hidden','upcoming','active'].includes(g.status)&&!g.cleanupInProgress&&!g.drawnAt&&g.drawnNumber==null&&
      Number.isSafeInteger(g.nextTicketNumber)&&g.nextTicketNumber>0&&
      Number.isSafeInteger(g.nextTicketNumber+items.length),'history_locked',409);
    // Complete all reads before any write. The global payment claim and the
    // canonical tickets document also serialize against live approvals.
    await Promise.all(items.map(async(v,i)=>{
      const code='row_'+(i+1)+'_duplicate_';
      const [t,r]=await tx.getAll(v.doc,v.request);
      insist(!t.exists&&!r.exists,code+'ticket',409);
      if(v.claim){
        const [claim,pending]=await tx.getAll(v.claim,ref(db,'References',key(v.reference)));
        const existing=await tx.get(db.collection('ticketRequests').where('reference','==',v.reference).limit(1));
        insist(!claim.exists&&!pending.exists&&existing.empty,code+'payment',409);
      }
    }));
    const now=new Date(),importedBy=actor.uid;
    for(const v of items){
      const {id,at,name,phone,ticket,reference,saleDate}=v;
      const number=Number.isSafeInteger(Number(v.canonical))?Number(v.canonical):v.canonical;
      if(db.online)require('./online.cjs').count(tx,db,saleDate,actor.uid,'Administrator','historical',PRICE);
      const meta={lotteryId:db.online||ID,requestId:id,source:'historical',search:terms({names:[name],phones:[phone],ticket,reference,senderReference:v.originalReference}),saleDate,importedBy,importedAt:now};
      tx.create(v.doc,{...meta,number,label:ticket,assignedAt:at,assignedBy:importedBy,drawEligible:true});
      tx.create(v.request,{...meta,lotteryName:g.name,status:'approved',quantity:1,
        name,phone,phoneHash:sha(phone),paymentRevision:revision,price:PRICE,total:PRICE,reference,
        originalCustomerReference:v.originalReference,verificationMethod:'historical_record',
        paymentClaimProtection:reference?'consumed_reference':'historical_no_reference',
        ticketNumbers:[number],ticketLabels:[ticket],createdAt:at,reviewedAt:now,reviewedBy:importedBy});
      if(v.claim)createPaymentClaim(tx,v.claim,{requestId:id,lotteryId:db.online||ID,createdBy:importedBy,at:now,reference,bankCategory:'historical'});
      tx.create(db.collection('dm4SaleAudit').doc(),{...meta,action:'importPreviouslySold',ticketLabel:ticket,adminId:importedBy,createdAt:now});
      audit(tx,db,actor,'previously_sold',id,{saleDate,label:ticket,hasReference:!!reference});
    }
    tx.update(lottery,{nextTicketNumber:g.nextTicketNumber+items.length,expandable:true,max:null});
    return {imported:items.length};
  },{maxAttempts:12});
}
module.exports={importRows,clean};
