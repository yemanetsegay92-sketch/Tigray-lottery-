'use strict';
const {randomInt}=require('node:crypto');
const {insist}=require('./dan-mart/policy.cjs');
const label=n=>String(n).padStart(6,'0');
const root=db=>db.collection('lotteries').doc('danmart4');
const holds=db=>root(db).collection('numberHolds');
const hold=(db,s)=>holds(db).doc(s);
const ticket=(db,n)=>db.collection('tickets').doc('danmart4_'+n);
const slot=(db,c,i)=>root(db).collection('shuffle').doc(c.series+'_'+i);
const reverse=(db,c,n)=>root(db).collection('positions').doc(c.series+'_'+n);
function preference(s=''){
 insist(typeof s==='string'&&(!s||(/^\d{1,6}$/.test(s)&&+s>0)),'enter_one_to_six_digits',400);
 return s?label(s):'';
}
async function available(tx,db,c,s,id){
 if(!s||+s<c.min||+s>c.max)return false;
 const [sold,reserved]=await tx.getAll(ticket(db,+s),hold(db,s));
 return !sold.exists&&(!reserved.exists||(!!id&&reserved.data().requestId===id));
}
async function owned(tx,db,s,id){
 if(!s)return null;
 const doc=await tx.get(hold(db,s));
 return doc.data()?.requestId===id?doc.ref:null;
}
// The inverse map finds a requested number even after a previous tail swap.
function index(c,n,snapshot){
 const i=snapshot.data()?.index??n-c.min;
 insist(Number.isInteger(i)&&i>=0&&i<c.remaining,'range_inconsistent',409);
 return i;
}
// Most random draws require no scan. If the first slot is held, sample a
// uniform rank among the unreserved slots, including near exhaustion.
async function pick(tx,db,c,s,id){
 const size=c.remaining,last=size-1;
 if(size<1||s&&!await available(tx,db,c,s,id))return null;
 let i=s?index(c,+s,await tx.get(reverse(db,c,+s))):randomInt(size);
 async function read(index){
  const n=(await tx.get(slot(db,c,index))).data()?.number??c.min+index;
  insist(Number.isSafeInteger(n)&&n>=c.min&&n<=c.max,'range_inconsistent',409);
  return n;
 }
 let n=await read(i);
 if(!s&&!await available(tx,db,c,label(n),id)){
  const snapshot=await tx.get(holds(db).where('number','>=',c.min).where('number','<=',c.max));
  const held=snapshot.docs.map(d=>d.data()).filter(h=>h.requestId!==id);
  if(held.length>=size)return null;
  insist(held.length>0,'range_inconsistent',409);
  const positions=await tx.getAll(...held.map(h=>reverse(db,c,h.number)));
  const excluded=held.map((h,j)=>index(c,h.number,positions[j]));
  i=randomInt(size-excluded.length);
  for(const k of excluded.sort((a,b)=>a-b))if(k<=i)i++;
  n=await read(i);
 }
 insist((!s||+s===n)&&await available(tx,db,c,label(n),id),'range_inconsistent',409);
 const tail=await tx.get(slot(db,c,last)),other=tail.data()?.number??c.min+last;
 if(i!==last){
  tx.set(slot(db,c,i),{number:other});
  tx.set(reverse(db,c,other),{index:i});
 }
 if(tail.exists)tx.delete(tail.ref);
 tx.delete(reverse(db,c,n));
 return {n,label:label(n),doc:ticket(db,n)};
}
module.exports={preference,available,hold,owned,pick};
