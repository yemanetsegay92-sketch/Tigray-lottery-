// CBE branch credits. Preserve the original parser for all other messages.
// A matching masked suffix is a routing check, never proof of payment.
globalThis.CBE = ((base) => {
  const link=(url,tail)=>{
    if(typeof url==='string'&&/^\d{4}$/.test(tail)){
      const b=/^https:\/\/apps\.cbe\.com\.et:100\/BranchReceipt\/(FT[A-Z0-9]{10})&(\d{8})$/.exec(url);
      if(b&&b[0]===url&&b[2].endsWith(tail))return {ft:b[1],format:'branch',url};
    }
    return base.link(url,tail);
  };
  function parse(text,tail,anchor=''){
    if(typeof text!=='string'||text.length>1200||!/^\d{4}$/.test(tail))return;
    if(!/BranchReceipt/i.test(text+' '+anchor))return base.parse(text,tail,anchor);
    const s=base.clean(text);
    if(/\b(?:otp|pin|password|debited|reversal|reversed|verification code|cancelled|failed)\b/i.test(s))return;
    const m=/^Dear [\p{L}\p{M} .'’,-]{1,100} your Account 1\*+(\d{4}) has been credited with ETB ([\d,]+(?:\.\d{1,2})?)\. Your Current Balance is ETB [\d,]+(?:\.\d{1,2})?\. Thank you for Banking with CBE!\.? for (?:Reciept|Receipt)\s*:?\s*(\S*)$/iu.exec(s);
    if(!m||m[1]!==tail||anchor&&m[3]&&anchor!==m[3])return;
    const r=link(anchor||m[3],tail),cents=base.money(m[2]);
    if(r?.format!=='branch'||!cents)return;
    return {...r,cents,identity:r.ft,oldIdentity:r.ft,plain:s.slice(0,s.indexOf('!')+1)};
  }
  return {...base,link,parse};
})(globalThis.CBE);
