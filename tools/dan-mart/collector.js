'use strict';
// Explicit opt-in. Existing ledger and automatic retry jobs stay in place.
// Never relay an SMS body,
// balance, payer, URL, phone number, unreferenced credit or historical import.
(()=>{
  const send=async m=>{
    const response=await fetch('http://127.0.0.1:49749/reader',{method:'POST',credentials:'omit',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(m),signal:AbortSignal.timeout(6000)});
    if(!response.ok)throw Error('Pair the authorized station again');
    return response.json();
  };
  const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
    x=>x.toString(16).padStart(2,'0')).join('');
  async function bind(code,number){
    const {account,route,armed,dmSince}=await chrome.storage.local.get(['account','route','armed','dmSince']);
    if(!/^\d{13}$/.test(number)||!number.endsWith(account)||!armed||!route)throw Error('Verify the authorized receiving device first');
    const accountHash=await hash('dm4-cbe|'+number);
    const {dmReceiver}=await chrome.storage.local.get('dmReceiver');
    if(dmReceiver&&dmReceiver!==accountHash)throw Error('Different receiver');
    const reg={accountHash,tail:account,channel:'collector',instance:crypto.randomUUID(),binding:crypto.randomUUID()};
    const {token}=await send({...reg,op:'bind',code});
    if(!token)throw Error('Station refused');
    const scope=await hash(account+'|'+route);
    const since=dmSince?.scope===scope?dmSince.since:Date.now();
    await chrome.storage.local.set({dmReceiver:accountHash,dmSince:{scope,since}});
    await chrome.storage.session.set({dmSession:{...reg,token,scope,since}});
  }
  if(typeof document!=='undefined'){
    document.getElementById('dmStop').onclick=async()=>{
      const {dmSession}=await chrome.storage.session.get('dmSession');
      await chrome.storage.session.remove('dmSession');
      await chrome.storage.local.remove('dmSince');
      if(dmSession)await send({...dmSession,op:'stop'}).catch(()=>{});
      document.getElementById('dmNote').textContent='Ledger disconnected. Local receipt retries unchanged.';
    };
    document.getElementById('dmPair').onclick=async()=>{
      const code=document.getElementById('dmCode');
      try{
        await bind(code.value.trim(),document.getElementById('dmAccount').value.trim());document.getElementById('dmNote').textContent='Station paired. Check the staff inbox.';
      }catch{document.getElementById('dmNote').textContent='Check the station and pairing code.';}
      finally{code.value='';document.getElementById('dmAccount').value='';}
    };
    return;
  }
  let busy=false;
  async function publish(){
    if(busy)return;
    busy=true;
    try{
      const {dmSession,live}=await chrome.storage.session.get(['dmSession','live']);
      if(!dmSession)return;
      const data=await chrome.storage.local.get(null);
      if(!data.armed|| !data.dmReceiver||dmSession.accountHash!==data.dmReceiver||dmSession.tail!==data.account||dmSession.scope!==await hash(data.account+'|'+data.route))return;
      const online=!!live?.online&&Date.now()-live.at<90000;
      await send({...dmSession,op:'pulse',online});
      if(data.gap){
        await send({...dmSession,op:'gap',online,event:{op:'gap',message:await hash(data.gap),problem:'gap'}});
      }
      for(const [id,r] of Book.entries(data)){
        if(r.initial||r.duplicateOf&&!r.internal||!(Date.parse(r.observed)>=dmSession.since))continue;
        const event=await hash('collector|'+id);
        const v2=r.job?.url&&CBE.link(r.job.url,data.account)?.format==='v2';
        const failure=v2&&['retry','review'].includes(r.state);
        const internal=r.internal||!r.ft;
        const adverse=/conflict|mismatch|different|transaction status|currency|revers|reject|declin/i.test(r.reason||'');
        const record={op:'credit',event,accountHash:data.dmReceiver,observedMs:Date.parse(r.observed),reference:r.ft||'',tail:data.account,cents:r.cents,currency:'ETB',
          ...(internal?{internalReference:r.id.toUpperCase(),smsHash:r.originalSms?await hash(r.originalSms):'',
             sourceKind:r.sourceKind||(v2?'v2':r.job?'receipt':'sms'),pendingReason:failure?'v2_pending':!r.ft?'no_ft':''}:{}),
          state:r.dm?.complete?'completed':r.state==='receipt'?'receipt':'pending',
          receiver:r.dm?.receiver||'',holder:r.dm?.holder||'',paidMs:r.dm?.paidMs||null,
          bankReceipt:r.dm?.complete===true,conflict:adverse||!!r.conflict||!!r.dm?.conflict||!!r.duplicateOf||(!internal&&r.state==='review')};
        const mark='dm_'+event,stamp=await hash(JSON.stringify(record));
        if(data[mark]===stamp)continue;
        if((await chrome.storage.session.get('dmSession')).dmSession?.token!==dmSession.token)return;
        await send({...dmSession,online,op:record.op,event:record});
        if(failure)await send({...dmSession,online,op:'gap',event:{op:'gap',problem:'v2_pending',message:event}});
        await chrome.storage.local.set({[mark]:stamp});
      }
    }catch{
      await chrome.action.setBadgeText({text:'PAIR'}).catch(()=>{});
    }finally{busy=false;}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session'&&changes.dmSession||area==='local'&&Object.keys(changes).some(k=>k.startsWith('credit_')))void publish();
  });
  chrome.alarms.onAlarm.addListener(()=>void publish());
})();
