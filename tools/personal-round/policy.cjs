'use strict';
const crypto=require('node:crypto');
const {ID,assert}=require('./db.cjs');
const {evaluateAutoPayment}=require('./lib/cbe-auto-eligibility');
module.exports=(db,account,mode,cutoff)=>{
  const PRICE=10,SIZE=999999,ACCOUNT=Object.freeze(account);
  const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
  const key=(...v)=>db.h(JSON.stringify([ID,mode,...v]));
  const fail=code=>{throw Error(code);},insist=assert;
  const ft=s=>typeof s==='string'&&/^FT[A-Z0-9]{8,30}$/.test(s);
  const ref=(d,c,id)=>d.doc('dm4'+c,id),receiver={id:'local',mode};
  const binding=r=>key(ACCOUNT,r);
  const actor=channel=>channel==='manual'?{uid:'local-employee'}:
    {device:'local',channel,account:key('station',channel)};
  const lottery=db.doc('lotteries',ID);
  if(!db.read(lottery.c,ID))db.write(lottery.c,ID,{name:ID,status:'active',price:PRICE,min:1,max:null,expandable:true,
    publicSubmissions:false,allocation:'random_without_replacement',nextTicketNumber:1,paymentAccounts:[ACCOUNT]});
  async function gate(tx,d,user){
    assert(d===db&&JSON.stringify(user)===JSON.stringify(actor(user.uid?'manual':user.channel))&&
      (user.uid||['whatsapp','imo','telegram','collector'].includes(user.channel)));
    const l=tx.get(lottery).data();
    assert(l.name===ID&&l.price===10&&l.publicSubmissions===false&&l.min===1&&(l.max===100000||l.max===null&&l.expandable===true)&&
      l.allocation==='random_without_replacement'&&l.status==='active'&&
      JSON.stringify(l.paymentAccounts)===JSON.stringify([ACCOUNT]));
    return {l,lottery,cutoff,receiver};
  }
  // INSERT_RC2_BANK_RULES
  function audit(tx,d,user,action,id,details={}){
    tx.create(d.doc('dm4Audit'),{lotteryId:ID,action,order:id,by:user.uid||user.channel,at:Date.now(),...details});
  }
  const control=d=>d.doc('settings','station-admin');
  const authorize=(cfg,user)=>cfg?.uid&&cfg.uid===user.uid?'administrator':'employee';
  return {actor,control,authorize,ID,PRICE,SIZE,ACCOUNT,sha,key,ft,ref,insist,fail,binding,gate,official,ledgerState,audit};
};
