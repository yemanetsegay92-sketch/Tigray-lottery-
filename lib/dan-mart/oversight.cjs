'use strict';
const {randomInt}=require('node:crypto');
const {ID,control,authorize,insist,audit}=require('./policy.cjs');
async function oversight(db,actor,p,env=process.env){
 const admin=async tx=>{const cfg=(await tx.get(control(db))).data();insist(authorize(cfg,actor)==='administrator');return cfg;};
 if(p.op==='final-draw'){
  insist(env.DM4_DRAW_ENABLED==='true'&&p.confirm===(db.online||ID),'draw_locked',423);
  const lot=db.collection('dm4Lotteries').doc(ID);
  // Only a closed registry is eligible. Recheck the exact revision before commit.
  const snapshot=await lot.get(),l=snapshot.data();
  insist(l?.status==='closed'&&!l.cleanupInProgress&&!l.drawnAt&&l.drawnNumber==null,'draw_locked',423);
  const q=db.collection('dm4Tickets').where('lotteryId','==',db.online||ID);
  const count=(await q.count().get()).data().count;
  insist(count>0&&count===l.nextTicketNumber-1,'inventory_review',409);
  const picked=(await q.offset(randomInt(count)).limit(1).get()).docs[0];
  return db.runTransaction(async tx=>{
   const cfg=await admin(tx);
   const [latest,ticket,sale]=await tx.getAll(lot,picked.ref,db.collection('dm4Sales').doc(picked.data().requestId));
   insist(cfg.active===false&&cfg.installationAccepted===true&&latest.updateTime.isEqual(snapshot.updateTime)&&
    picked.updateTime.isEqual(ticket.updateTime)&&ticket.data().drawEligible!==false&&sale.data()?.status==='approved'&&
    sale.data().lotteryId===(db.online||ID)&&sale.data().ticketLabels?.includes(ticket.data().label),'draw_locked',423);
   const unresolved=await tx.get(db.collection('dm4Orders').where('attention','==',true).limit(1));
   const gaps=await tx.get(db.collection('dm4Gaps').where('state','==','open').limit(1));
   insist(unresolved.empty&&gaps.empty,'reconcile_first',409);
   const winner=ticket.data().label;
   tx.update(lot,{status:'drawn',drawnNumber:winner,drawnAt:new Date(),drawnBy:actor.uid});
   audit(tx,db,actor,'draw_saved',picked.id,{winner,count});
   return {winner,count};
  });
 }
 const ledger=p.op==='ledger',collection=db.collection(ledger?'dm4Credits':'dm4Audit');
 let q=collection.orderBy(ledger?'receivedAt':'at','desc');
 if(p.after){
  insist(typeof p.after==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.after));
  const cursor=await collection.doc(p.after).get();insist(cursor.exists);q=q.startAfter(cursor);
 }
 const docs=(await q.limit(101).get()).docs;
 await db.runTransaction(async tx=>{await admin(tx);audit(tx,db,actor,'access_'+p.op,ID);});
 return {rows:docs.slice(0,100).map(d=>{
   const v=d.data();
   return ledger?[v.receivedAt.toDate().toISOString(),v.internalReference?'Internal YOAS ID '+v.internalReference:'',v.receiverReference?'Bank FT '+v.receiverReference:'No bank FT',v.pendingReason||'',v.cents/100+' ETB',v.conflict?'conflict':v.state,v.consumedBy||'unused',...(db.online?[v.senderName||'',v.senderBank||'',v.paidMs?new Date(v.paidMs).toISOString():'Time unconfirmed',v.account||'']:[])]:
    [v.at.toDate().toISOString(),v.by,v.workstation||'',v.operator||'',v.action,v.id,v.reason||v.note||''];
 }),...(ledger?{attachable:docs.slice(0,100).map(d=>{const b=d.data();return b.internalReference&&!b.receiverReference&&!b.conflict?{id:b.internalReference,version:b.hash}:null})}:{}),after:docs.length>100?docs[99].id:null};
}
module.exports={oversight};
