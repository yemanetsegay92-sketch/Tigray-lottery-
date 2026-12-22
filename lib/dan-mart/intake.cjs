'use strict';
const {ID,PRICE,sha,key,ft,insist,fail}=require('./policy.cjs');
const {parse}=require('../../tools/yoas-desktop/app/parse.cjs');
const {fileType,amountFromText}=require('../yoas/receipt.cjs');
const {extractReferenceFromReceipt}=require('../cbe-receipt-reference');
const {validSignature,readFinalReceipt}=require('../checket-private-receipt');
const {BUCKET,TYPES}=require('../../api/customer/_receipt-upload');

async function store(bytes,row){
  const file=require('firebase-admin/storage').getStorage().bucket(BUCKET).file(row.proofPath);
  try{
    await file.save(bytes,{resumable:false,validation:'crc32c',preconditionOpts:{ifGenerationMatch:0},
      metadata:{contentType:row.proofMime,cacheControl:'private, no-store'}});
  }catch(e){if(Number(e.code)!==412)throw e;}
  const saved=await readFinalReceipt({...row,lotteryId:ID});
  insist(sha(saved.buffer)===row.digest,'receipt_storage_mismatch',409);
}
function identity(actor,p){
  const channel=actor.uid?'manual':actor.channel;
  insist(['manual','telegram','whatsapp','imo'].includes(channel),'invalid_source');
  insist(/^[a-zA-Z0-9_-]{1,160}$/.test(p.message||'') && typeof p.message==='string','message_id',400);
  if(!actor.uid)insist(typeof p.route==='string' && /^[a-f0-9]{64}$/.test(p.route),'conversation_id',400);
  const route=key(channel,actor.account||actor.uid,actor.uid?p.message:p.route);
  const mid=key(route,p.message);
  const digest=key(p.text||'',p.bytes||'',p.fields||null,p.error||'',p.stable!==false,p.sentMs||0);
  return {channel,route,mid,digest};
}
async function part(actor,p,deps){
  let fields;
  if(actor.channel==='telegram' && p.fields){
    const {names,phones,flags}=p.fields;
    insist([names,phones,flags].every(a=>Array.isArray(a)&&a.length<=10&&
      a.every(v=>typeof v==='string'&&v.length<=90)),'malformed_fields',400);
    fields={names,phones,flags:flags.length?['unclear_input']:[]};
    if(names.some(n=>parse('Name: '+n).names[0]!==n)||phones.some(s=>!/^0[79]\d{8}$/.test(s)))
      fields.flags.push('invalid_details');
  }else{
    if(p.text && (typeof p.text!=='string'||p.text.length>320))fail('text_size');
    fields=parse(p.text||'');
  }
  if(p.error)fields.flags.push('media_or_message_changed');
  if(p.stable===false)fields.flags.push('identity_unconfirmed');
  if(!p.bytes)return fields;
  if(typeof p.bytes!=='string'||p.bytes.length>2800000)fail('receipt_size');
  const bytes=Buffer.from(p.bytes,'base64'),mime=fileType(bytes);
  if(!TYPES[mime]||bytes.length>TYPES[mime].max||!validSignature(bytes,mime)||
     bytes.toString('base64')!==p.bytes){
    fields.flags.push('unsupported_receipt');
    return fields;
  }
  const digest=sha(bytes);
  const info={digest,proofMime:mime,proofBytes:bytes.length,
    proofPath:'payment-proofs/'+ID+'/'+digest+'.'+TYPES[mime].ext};
  await (deps.store||store)(bytes,info);
  const lines=[];
  const result=deps.env.LOTTERY_CBE_RECEIPT_OCR_ENABLED==='true' ?
    await extractReferenceFromReceipt({buffer:bytes,mime,bank:'cbe',recognizeImage:deps.recognizeImage,
      onText:t=>lines.push(t)}):{};
  const text=lines.join('\n').replace(/(\d),(?=\d{3}(?:\.\d{1,2})?\b)/g,'$1');
  const {amount,debit}=require('./amount.cjs').principal(text,amountFromText);
  const refs=new Set(result.candidates?.map(v=>v.reference));
  if(!result.ok||!ft(result.reference)||refs.size!==1||!refs.has(result.reference))fields.flags.push('ft_unclear');
  if(amount!==PRICE*100)fields.flags.push(amount===null?'amount_unknown':'amount_review');
  const senderReference=result.ok&&refs.size===1?result.reference:'';
  fields.image={...info,reference:senderReference,senderReference,debit,cents:amount};
  return fields;
}
function merge(row,fields,p,now,cutoff){
  const names=[...new Set([...row.names,...fields.names])];
  const phones=[...new Set([...row.phones,...fields.phones])];
  const flags=new Set([...row.flags,...fields.flags]);
  if(names.length>1||phones.length>1)flags.add('ambiguous_customer');
  if(row.digest&&fields.image&&row.digest!==fields.image.digest)flags.add('multiple_receipts');
  if(!row.digest&&fields.image)Object.assign(row,fields.image);
  if(row.channel!=='manual' && (!Number.isSafeInteger(p.sentMs)||p.sentMs<cutoff||
      p.sentMs>now+60000||p.sentMs<now-86400000))flags.add('outside_intake_window');
  const sent=row.channel==='manual'?now:(Number.isSafeInteger(p.sentMs)?p.sentMs:now);
  row.first=Math.min(row.first??sent,sent);
  row.last=Math.max(row.last??sent,sent);
  if(row.last-row.first>1800000)flags.add('outside_match_window');
  const missing=[];
  if(!names.length)missing.push('name');
  if(!phones.length)missing.push('phone');
  if(!row.digest)missing.push('receipt');
  const hold=flags.size===1&&flags.has('identity_unconfirmed')&&missing.length;
  const state=flags.size&&!hold?'review':missing.length?'incomplete':'unsubmitted';
  return {...row,names,phones,missing,flags:[...flags],state,updatedAt:new Date(now)};
}
module.exports={identity,part,merge,store};
