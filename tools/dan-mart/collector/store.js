// A serialized worker owns writes. One storage.set commits the payment,
// its due job and the message fingerprint together, before any network I/O.
globalThis.Book = (() => {
  const validKey = s=>/^[a-f0-9]{64}$/.test(s);
  const entries = data => Object.entries(data).filter(([k,r])=>k.startsWith('credit_') && r?.id);
  const records = data => entries(data).map(([,r])=>r).filter(r=>!r.duplicateOf);
  const isPending = r=>!r.ft||['queued','retry','review'].includes(r.state);
  const status = (r)=>r.conflict?'Conflict':!r.ft&&!r.job?'No link · review':({queued:'Queued',retry:'Retry scheduled',review:'Pending review',receipt:'Receipt read',sms:'SMS only'})[r.state]||'SMS only';
  const safeRecord = r => {
    const {job,keys,originalSms,nativeKey,bodyKey,...value}=r;
    return value;
  };
  function validate(r,tail) {
    const l=r.url && CBE.link(r.url,tail);
    return (r.originalSms===undefined||typeof r.originalSms==='string'&&r.originalSms.length<=1200)&&
      (!r.nativeKey||validKey(r.nativeKey))&&r.tail===tail && validKey(r.key) && Array.isArray(r.oldKeys) && r.oldKeys.length<=3 && r.oldKeys.every(validKey)
      && (r.ft===''||CBE.ref.test(r.ft)) && Number.isSafeInteger(r.cents) && r.cents>0
      && (r.url===''||l&&l.ft===r.ft)
      && (r.bodyKey===undefined || validKey(r.bodyKey) && /^\d{4}$/.test(r.senderTail)
        && typeof r.sender==='string' && (!r.sender||CBE.namePattern.test(r.sender)));
  }
  function index(data) {
    const byKey=new Map(),byFt=new Map(),byBody=new Map();
    for(const [k,r] of entries(data)) {
      byKey.set(k.slice(7),k);
      if(r.nativeKey)byKey.set(r.nativeKey,k);
      if(r.bodyKey)byBody.set(r.bodyKey,k);
      for(const x of r.keys||[]) byKey.set(x,k);
      if(r.ft && !r.duplicateOf) byFt.set(r.ft,k);
    }
    return {byKey,byFt,byBody};
  }
  function collect(data,rows,{tail,first=false,now=Date.now()}) {
    if (!/^\d{4}$/.test(tail) || data.account && data.account!==tail || !Array.isArray(rows) || rows.length>1500) throw Error('Scope');
    const {byKey,byFt,byBody}=index(data), patch={},seen=new Map();
    let added=0,issues=0;
    for(const r of rows) {
      if(!validate(r,tail)) throw Error('Row');
      if(seen.has(r.nativeKey||r.key)) issues++;
      seen.set(r.nativeKey||r.key,r.cents);
      let k=byKey.get(r.nativeKey)||byKey.get(r.key)||byFt.get(r.ft);
      const prior=k&&(patch[k]||data[k]);
      const distinct=r.nativeKey&&prior?.nativeKey&&r.nativeKey!==prior.nativeKey&&!r.ft&&!r.url;
      if(distinct){k='credit_'+r.nativeKey;added++;}
      if(!k&&r.bodyKey&&!r.url){
        const match=byBody.get(r.bodyKey),older=patch[match]||data[match];
        if(!r.nativeKey||!older?.nativeKey||older.nativeKey===r.nativeKey)k=match;
      }
      if (!k) {
        // Older v0.2 records without an FT can match an exact message hash.
        const candidates=[...new Set(r.oldKeys.map(x=>byKey.get(x)).filter(Boolean))].filter(key=>{
          const old=patch[key]||data[key];
          return (!r.nativeKey||!old.nativeKey||old.nativeKey===r.nativeKey)&&!old.ft && !old.job && (!old.state||old.state==='sms') && old.cents===r.cents;
        });
        if (candidates.length===1) k=candidates[0];
        else if (candidates.length>1) {issues++;continue;}
      }
      if(!k) { k='credit_'+r.key; added++; }
      const previous=patch[k]||data[k];
      if (previous && (previous.cents!==r.cents || r.ft && previous.ft && previous.ft!==r.ft)) {
        patch[k]={...previous,conflict:true,state:'review',reason:'Conflicting SMS for the same reference'};
        issues++;continue;
      }
      if (previous?.duplicateOf) continue;
      const record=previous?{...previous}:{id:'YOAS-'+crypto.randomUUID(),ft:r.ft,cents:r.cents,
        initial:first,observed:new Date(now).toISOString(),state:'sms',category:'Unknown'};
      if(!record.originalSms&&r.originalSms)record.originalSms=r.originalSms;
      if(!record.nativeKey&&r.nativeKey)record.nativeKey=r.nativeKey;
      if(record.nativeKey)byKey.set(record.nativeKey,k);
      if(!record.ft)record.internal=true;
      if(!record.sourceKind)record.sourceKind=r.url&&CBE.link(r.url,tail)?.format==='v2'?'v2':'sms';
      if (r.ft && !record.ft) record.ft=r.ft;
      if(r.bodyKey) {
        record.bodyKey=r.bodyKey;
        byBody.set(r.bodyKey,k);
        if(r.sender && !record.sender)record.sender=r.sender;
        if(!record.senderTail)record.senderTail=r.senderTail;
      }
      // Retry only the affected old jobs once when their exact SMS is seen again.
      if(record.state==='review' && !record.conflict && record.job?.url===r.url && r.url &&
         !record.job.rechecked && ['Receiver missing or different','Network or reader unavailable'].includes(record.reason)) {
        record.state='queued';
        record.job={...record.job,attempts:0,due:now,rechecked:true};
        delete record.reason;
      }
      if (r.url && !record.job && !record.conflict && !['receipt','review'].includes(record.state)) {
        record.state='queued';
        record.job={url:r.url,tail,due:now,attempts:0,rechecked:true};
      }
      if(k!=='credit_'+r.nativeKey&&!record.keys?.includes(r.key) && k!=='credit_'+r.key) record.keys=[...(record.keys||[]),r.key];
      if(k!=='credit_'+r.nativeKey)byKey.set(r.key,k);
      if(record.ft) byFt.set(record.ft,k);
      if(!previous || JSON.stringify(previous)!==JSON.stringify(record)) patch[k]=record;
    }
    return {patch,added,issues};
  }
  function settle(data,key,outcome,now=Date.now()) {
    const r=data[key];
    if (!r?.job || r.job.tail!==data.account || r.conflict || r.duplicateOf) return {};
    const {job,reason,...base}=r;
    if(!r.ft)base.internal=true;
    if (!outcome.details) {
      const attempts=job.attempts+1;
      const retry=outcome.retry && attempts<7;
      const delay=Math.max([30,60,120,300,900,3600][attempts-1]||0,outcome.wait||0);
      return {[key]:{...base,state:retry?'retry':'review',reason:outcome.reason,
        job:{...job,...(outcome.shareOnly?{shareOnly:true}:{}),attempts,due:retry?now+delay*1000:null}}};
    }
    const details={...outcome.details};
    if(!details.sender && base.sender)details.sender=base.sender;
    if(!details.senderTail && base.senderTail)details.senderTail=base.senderTail;
    const other=entries(data).find(([k,v])=>k!==key && !v.duplicateOf && v.ft===details.ft);
    const completed={...base,...details,state:'receipt',readAt:new Date(now).toISOString()};
    if (!other) return {[key]:completed};
    const [k,old]=other;
    const conflict=!!base.internal||old.cents!==base.cents || old.conflict ||
      ['senderTail','sender','bank'].some(field=>old[field] && details[field] && old[field]!==details[field]);
    // Preserve both audit identities but count an FT only once.
    const winner=conflict?{...old,conflict:true,state:'review',reason:'Conflicting receipts for one FT'}:
      {...old,...Object.fromEntries(Object.entries(details).filter(([field,value])=>value || !old[field])),state:'receipt',readAt:completed.readAt};
    delete winner.job;
    if (!conflict) delete winner.reason;
    return {[k]:winner,[key]:{...base,ft:details.ft,state:'duplicate',duplicateOf:old.id,conflict:!!conflict}};
  }
  function due(data,now=Date.now()) {
    return entries(data).filter(([,r])=>['queued','retry'].includes(r.state) && !r.conflict &&
      r.job?.tail===data.account && r.job.due<=now && CBE.link(r.job.url,data.account))
      .sort((a,b)=>a[1].job.due-b[1].job.due);
  }
  return {entries,records,collect,settle,due,status,safeRecord,isPending};
})();
