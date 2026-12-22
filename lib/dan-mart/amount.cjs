'use strict';
// Restrict recognition to the standalone BOA principal line. A balance,
// fee, VAT, total or notification is never a substitute for the principal.
function principal(text,standard){
  const parts=[],values=new Set();
  let debit=false;
  for(const line of String(text).normalize('NFKC').split(/\r?\n/)){
    if(!/\bdebited\b/i.test(line)){parts.push(line);continue;}
    debit=true;
    const m=/^\s*ETB\s+([1-9]\d{0,6})(?:\.(\d{1,2}))?\s+debited[.]?\s*$/i.exec(line);
    if(!m)return {amount:null,debit};
    values.add(Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')));
  }
  const other=standard(parts.join('\n'));
  if(!debit)return {amount:other,debit};
  if(/\b(?:reversed|reversal|refunded|failed|pending|cancelled|unsuccessful)\b/i.test(text))return {amount:null,debit};
  if(other===null&&parts.some(l=>/^\s*(?:(?:transaction|transfer|transferred|payment|paid|sent)\s+amount|amount\b|መጠን ገንዘብ|ዝተላእከ ገንዘብ)/iu.test(l)))return {amount:null,debit};
  if(other!==null)values.add(other);
  return {amount:values.size===1?[...values][0]:null,debit};
}
module.exports={principal};
