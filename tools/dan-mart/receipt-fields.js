// Additional evidence from the official bank result only. The original parser
// has already required matching FT, amount and recipient suffix. Never fill
// missing receiver details from configuration or from the customer's image.
function dmEvidence(d,get,when,currency){
  const values=names=>[...new Set(names.map(k=>get(k).trim().toUpperCase().replace(/\s+/g,' ')).filter(Boolean))];
  const states=values(['status','transactionStatus']);
  const numbers=values(['creditAccountNo','creditAccountNumber','receiverAccount','receiverAccountNumber',
    'creditAccount','beneficiaryAccount','beneficiaryAccountNumber','toAccount','payeeAccount','creditedAccount'])
    .map(s=>s.replace(/[\s-]/g,''));
  const names=values(['receiverName','receiverAccountHolder','creditAccountHolder','creditAccountName','beneficiaryName','payeeName']);
  const times=values(['transactionDateTime','transactionTime','dateTime']);
  const full=numbers.filter(n=>/^\d{8,30}$/.test(n));
  const receiver=full[0]||'',holder=names[0]||'';
  const paidMs=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(when)?Date.parse(when):null;
  const conflict=names.length>1||new Set(full).size>1||states.length>1||times.length>1||
    numbers.some(n=>!/^\d{8,30}$/.test(n)&&!/^[\dX*•]*[X*•]\d{4,8}$/.test(n))||
    (states.length===1&&!['COMPLETED','SUCCESS','SUCCESSFUL'].includes(states[0]));
  return {receiver,holder,paidMs:Number.isFinite(paidMs)?paidMs:null,conflict,
    complete:!!(!conflict&&receiver&&holder&&paidMs&&/^ETB$/i.test(currency)&&states.length===1)};
}
