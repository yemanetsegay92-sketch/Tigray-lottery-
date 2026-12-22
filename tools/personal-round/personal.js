'use strict';
// Optional channel in the ORIGINAL collector. All account and retry controls
// remain with the original worker. No import, no login, no unlock or new GET.
(()=>{
  const session=chrome.storage.session,local=chrome.storage.local;
  const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),
    b=>b.toString(16).padStart(2,'0')).join('');
  async function send(m){
    const res=await fetch('http://127.0.0.1:49751/reader',{method:'POST',headers:{'Content-Type':'application/json'},
      credentials:'omit',redirect:'error',body:JSON.stringify({...m,channel:'collector'}),signal:AbortSignal.timeout(7000)});
    if(!res.ok)throw Error('Disconnected');
    return res.json();
  }
  if(typeof document!=='undefined'){
    const el=id=>document.getElementById(id);
    el('yPair').onclick=async()=>{
      try{
        const d=await local.get(['armed','account','route','ySince']);
        if(!d.armed||!d.route||!/^\d{4}$/.test(d.account)||d.account==='8013')throw Error();
        const binding=await hash(d.account+'|'+d.route);
        const meta={instance:crypto.randomUUID(),binding};
        const {token,key}=await send({...meta,op:'bind',tail:d.account,code:el('yCode').value.trim()});
        if(!token||!key)throw Error();
        const since=d.ySince?.binding===binding?d.ySince.since:Date.now();
        await local.set({ySince:{binding,since}});
        await session.set({ySession:{...meta,token,key,since}});
        el('yNote').textContent='Test link paired. Check the local dashboard.';
      }catch{el('yNote').textContent='Check current binding and personal test code. Do not change account.';}
      el('yCode').value='';
    };
    el('yOff').onclick=async()=>{
      const {ySession:s}=await session.get('ySession');
      await session.remove('ySession');await local.remove('ySince');
      if(s)await send({token:s.token,instance:s.instance,binding:s.binding,op:'stop'}).catch(()=>{});
      el('yNote').textContent='Test link disconnected. Collection and retries unchanged.';
    };
    return;
  }
  async function link(data,r){
    const {ySession:s}=await session.get('ySession');
    if(!s||!data.armed||data.account==='8013'||s.binding!==await hash(data.account+'|'+data.route)||
       r&&(r.initial||r.duplicateOf||!(Date.parse(r.observed)>=s.since)))return;
    return s;
  }
  self.y4Wanted=async r=>!!(await link(await local.get(['armed','route','account']),r));
  self.y4Evidence=async(data,r,outcome,patch)=>{
    const s=await link(data,r);if(!s)return;
    const ref=outcome.details?.ft;
    const id=await hash('y4|'+r.id);
    if(!ref){
      if(r.job?.url&&CBE.link(r.job.url,data.account)?.format==='v2'){
        patch['y4_hold_'+id]=true;
      }
      return;
    }
    const v=outcome.y4;
    if(!v)return;
    const iv=crypto.getRandomValues(new Uint8Array(12)),bytes=new TextEncoder();
    const key=await crypto.subtle.importKey('raw',Uint8Array.from(s.key.match(/../g),x=>parseInt(x,16)),
      'AES-GCM',false,['encrypt']);
    const b=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,
      additionalData:bytes.encode(JSON.stringify([ref,r.cents,data.account]))},key,bytes.encode(JSON.stringify(v))));
    patch['y4_receipt_'+await hash(ref)]=btoa(String.fromCharCode(...iv,...b));
  };
  let busy=false,again=false;
  async function publish(){
    if(busy){again=true;return;}
    busy=true;
    try{
      if(!(await session.get('ySession')).ySession)return;
      const data=await local.get(null),s=await link(data);if(!s)return;
      const {live}=await session.get('live');
      const meta={token:s.token,binding:s.binding,instance:s.instance,online:!!live?.online&&Date.now()-live.at<90000};
      await send({...meta,op:'pulse'});
      async function post(record){
        const marker='y4_sent_'+(record.message||record.event),stamp=await hash(JSON.stringify(record));
        if(data[marker]===stamp)return;
        if((await session.get('ySession')).ySession?.token!==s.token)return;
        const res=await send({...meta,op:record.op,event:record});
        if(res.state==='queued')await local.set({[marker]:stamp});
      }
      if(data.gap)await post({op:'gap',problem:'missed',message:await hash(data.gap)});
      for(const [,r] of Book.entries(data)){
        if(r.initial||r.duplicateOf||!(Date.parse(r.observed)>=s.since))continue;
        const event=await hash('y4|'+r.id);
        const hold=data['y4_hold_'+event]||r.job?.url&&CBE.link(r.job.url,data.account)?.format==='v2'&&
          ['review','retry'].includes(r.state);
        if(hold||(!r.ft&&r.state==='review'))await post({op:'gap',problem:hold?'v2_pending':'unsubmitted',message:event});
        if(!r.ft)continue;
        await post({op:'credit',event,tail:data.account,currency:'ETB',cents:r.cents,reference:r.ft,
          envelope:data['y4_receipt_'+await hash(r.ft)]||'',conflict:!!(hold||r.conflict||r.state==='review')});
      }
    }catch{/* A stopped dashboard must never pause the collector or its existing bank jobs. */}
    finally{busy=false;if(again){again=false;void publish();}}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session'&&changes.ySession||area==='local'&&Object.keys(changes).some(k=>k.startsWith('credit_')))void publish();
  });
  chrome.alarms.onAlarm.addListener(()=>void publish());
})();
