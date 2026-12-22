'use strict';
// Trusted installer or transaction-guarded manager. No public registration.
const {ID,spec,payment,ACCOUNT,control,roster,insist,audit}=require('../../lib/dan-mart/policy.cjs');
const {staffTenant}=require('../../lib/dan-mart/auth.cjs');
const {validate,seats,verify}=require('./staff.cjs');
async function openRegister(db,tenant,input,by,commit=false,guard){
 const plan=validate(input);
 insist(plan.users.length===1&&input.users.every(u=>u.uid)&&plan.tenantId===await staffTenant(db)&&
   typeof by==='string'&&by.length>=3&&(guard||ACCOUNT.number),'private_setup_invalid');
 const ready=await verify(tenant,plan);
 insist(ready.ready.includes('administrator'),'admin_not_verified');
 const cfg={...seats(plan),tenantId:plan.tenantId,devices:[],staffOnly:true,
   active:false,installationAccepted:false,verifiedAtMs:null,verifiedBinding:null,startMs:null};
 roster(cfg);
 const conf=db.collection('securityConfiguration');
 return db.runTransaction(async tx=>{
  const lot=db.collection('dm4Lotteries').doc(ID),ctl=control(db);
  const [a,b,publicDoc,activation,auth,general]=await tx.getAll(lot,ctl,db.collection('lotteries').doc(ID),
    db.collection('autoApprovalActivations').doc(ID),conf.doc('dm4Auth'),conf.doc('adminAuth'));
  insist(!a.exists&&!b.exists&&!publicDoc.exists&&!activation.exists,'registration_conflict',409);
  insist(auth.data()?.tenantId===plan.tenantId&&general.data()?.tenantId!==plan.tenantId&&
    general.data()?.publicAdminRecoveryBlocked===true,'tenant_changed',409);
  for(const name of ['dm4Tickets','dm4Sales','dm4Orders','dm4Credits','dm4References']){
    insist((await tx.get(db.collection(name).limit(1))).empty,'existing_register',409);
  }
  if(commit===true){
    if(!guard)insist(!(await tx.get(db.collection('dm4Setup').doc(ID))).data()?.payment,'use_manager_for_registration',409);
    const staged=guard?await guard(tx):null;
    const settings=payment(staged?{payment:staged}:cfg);
    insist(settings.account.number,'missing_receiver',409);
    tx.create(ctl,guard?{...cfg,managed:true,...(staged?{payment:staged}:{})}:cfg);
    tx.create(lot,{...spec(),paymentAccounts:[settings.account],price:settings.price,paymentRevision:settings.revision});
    audit(tx,db,{uid:by},'register_opened_sales_locked',ID,{assignments:cfg.assignments,administrator:cfg.administrator});
  }
  return {created:commit===true,...ready,purchases:false};
 });
}
module.exports={openRegister};
