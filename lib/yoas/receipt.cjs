'use strict';
const {extractReferenceFromReceipt}=require('../cbe-receipt-reference');
const {TYPES}=require('../../api/customer/_receipt-upload');
const {target,fingerprint}=require('./checkout-policy.cjs');

function fileType(b){
  if(!Buffer.isBuffer(b)||b.length<16)return null;
  if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png';
  if(b.subarray(0,3).toString('hex')==='ffd8ff')return 'image/jpeg';
  if(b.subarray(0,5).toString()==='%PDF-')return 'application/pdf';
  if(b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return null;
}
function amountFromText(text){
  // Match principal amounts only. A balance, charge, date or reference is never a fallback.
  const amounts=new Set();
  for(const line of String(text).normalize('NFKC').split(/\r?\n/)){
    const label=/^\s*(?:(?:transaction|transfer|transferred|payment|paid|sent)\s+amount|amount(?:\s+(?:paid|transferred|sent))?|መጠን ገንዘብ|ዝተላእከ ገንዘብ)(?=\s|[:፡፦]|$)\s*[:፡፦]?\s*/iu;
    if(!label.test(line))continue;
    const match=/^(?:(ETB|Birr|ብር)\s*)?([1-9]\d{0,6})(?:\.(\d{1,2}))?\s*(ETB|Birr|ብር)?\s*$/iu.exec(line.replace(label,''));
    if(!match||(!match[1]&&!match[4])||(match[1]&&match[4]))return null;
    amounts.add(Number(match[2])*100+Number((match[3]||'').padEnd(2,'0')));
  }
  return amounts.size===1?[...amounts][0]:null;
}
function quantityFor(amountMinor,price){
  if(price!==10 || !Number.isSafeInteger(amountMinor))return null;
  const unit=price*100;
  return amountMinor>=unit&&amountMinor<=unit*5&&amountMinor%unit===0?amountMinor/unit:null;
}
async function extractOriginal(buffer,price){
  const mime=fileType(buffer);
  if(!mime||buffer.length>TYPES[mime].max)return {review:'receipt_format_or_size'};
  const texts=[];
  const ref=await extractReferenceFromReceipt({buffer,mime,bank:'cbe',onText:text=>texts.push(text)});
  const amountMinor=amountFromText(texts.join('\n'));
  const quantity=quantityFor(amountMinor,price);
  if(!ref.ok||new Set(ref.candidates?.map(c=>c.reference)).size!==1)
    return {review:'reference_missing_or_ambiguous'};
  if(!quantity)return {review:amountMinor===null?'unclear_amount':'unsupported_amount',amountMinor};
  return {quantity,amountMinor,mime,extraction:ref,reference:ref.reference,digest:fingerprint(buffer)};
}
module.exports={target,fingerprint,fileType,amountFromText,quantityFor,extractOriginal};
