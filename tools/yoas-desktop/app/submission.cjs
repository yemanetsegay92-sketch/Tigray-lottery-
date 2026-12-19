'use strict';
const {summarize,now,TTL}=require('./inbox.cjs');
const endpoint='https://www.tigraylottery.com/api/customer/create-request';
const reasons=new Set(['pilot_disabled','conversation_changed','checkout_changed','lottery_unavailable',
  'receipt_format_or_size','reference_missing_or_ambiguous','unclear_amount','unsupported_amount',
  'duplicate_receipt','uncertain_submission']);
const review=reason=>({status:'review',reason});
function submission(credential,transport=fetch){
  if(!/^[A-Za-z0-9_-]{43}$/.test(credential))throw Error('Pair this desktop first');
  async function send(ids,signal){
    const response=await transport(endpoint,{method:'POST',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},
      signal:AbortSignal.any([signal,AbortSignal.timeout(65000)]),
      body:JSON.stringify({action:'yoas-submit-test-222',ids})});
    if(response.status===404)return review('pilot_disabled');
    if(!response.ok)throw Object.assign(Error('Submission unavailable'),{status:response.status});
    const data=await response.json();
    if(data.status==='submitted'&&Number.isInteger(data.quantity)&&data.quantity>=1&&data.quantity<=5&&
      data.amountMinor===data.quantity*1000)
      return {status:'submitted',quantity:data.quantity,amountMinor:data.amountMinor};
    if(data.status==='review'&&reasons.has(data.reason))
      return {...review(data.reason),amountMinor:Number.isSafeInteger(data.amountMinor)?data.amountMinor:null};
    return review('uncertain_submission');
  }
  async function drain(store,signal,pending){
    for(const row of [...store.data.rows]){
      const view=summarize(row);
      // An old inbox row, a clipboard item or a mixed activation window is never submitted.
      if(row.bridge||view.state!=='matched'||!row.parts.every(x=>x.source&&x.batch===row.parts[0].batch))continue;
      const current=()=>!signal.aborted&&!store.failed&&store.data.running&&row.first>now()-TTL&&
        store.data.rows.includes(row)&&row.version===view.version;
      if(!current()||await pending()||!current())return;
      const result=await send(row.parts.map(x=>x.source),signal);
      if(!current())return;
      store.commit(()=>{
        row.bridge={...result,pilot:true};
        if(result.status==='review')row.flags.push(result.reason);
        row.version++;
      });
    }
  }
  return {drain,pilot:true};
}
module.exports={submission};
