'use strict';
const {setTimeout:delay}=require('node:timers/promises');
const {accept,expire,invalidate,hash,now,TTL,roomForImage}=require('./inbox.cjs');
const {normalize,LIMIT}=require('./image.cjs');
const endpoint='https://www.tigraylottery.com/api/telegram/desktop-intake';

function channel(credential,transport=fetch) {
  if(!/^[A-Za-z0-9_-]{43}$/.test(credential))throw Error('Pair this desktop first');
  return async (body,signal)=>{
    const res=await transport(endpoint,{
      method:'POST',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},
      body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])
    });
    if(!res.ok)throw Object.assign(Error('Queue unavailable'),{status:res.status});
    if(!res.headers.get('content-type')?.startsWith('application/json'))throw Error('Invalid response');
    const chunks=[];
    let length=0;
    for await (const chunk of res.body) {
      length+=chunk.length;
      if(length>750000) throw Error('Response too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks));
  };
}

// Process one version at a time. A restart after disk commit and before ACK
// redelivers that version. The durable message ledger makes the retry harmless.
async function pullOne({call,store,signal,decode=normalize,keepOriginal=false,sweep=false}) {
  const {item}=await call(sweep?{op:'next',sweep:true}:{op:'next'},signal);
  signal.throwIfAborted();
  if(item===null)return false;
  const {box,id,version,event:e}=item;
  const reference={box,id,version};
  if(!Number.isSafeInteger(e.mid)||e.mid<1 || !Number.isSafeInteger(e.date) ||
    e.date>now()+60 || !/^[a-f0-9]{64}$/.test(e.scope) ||
    !Number.isInteger(e.count)||e.count<0||e.count>16 ||
    !['message','edited','deleted'].includes(e.kind))throw Error('Invalid event');
  const key=e.scope+':'+e.mid;
  const db=store.data;
  let image,issue;
  if(e.kind==='message' && e.count && !db.seen[key] && e.date>now()-TTL) {
    const parts=[];
    for(let index=0;index<e.count;index++){
      const part=await call({op:'chunk',...reference,index},signal);
      signal.throwIfAborted();
      if(part.stale)return true;
      const bytes=Buffer.from(part.bytes,'base64');
      if(bytes.length>500000)throw Error('Invalid chunk');
      parts.push(bytes);
    }
    const data=Buffer.concat(parts);
    if(data.length>LIMIT||hash(data)!==e.digest)throw Error('Incomplete media');
    try {image={unique:e.unique,bytes:await decode(data)};}
    catch {
      const document=data.subarray(0,5).toString()==='%PDF-' ||
        (data.toString('ascii',0,4)==='RIFF' && data.toString('ascii',8,12)==='WEBP');
      if(keepOriginal)image={unique:e.unique,bytes:data,document:true};
      if(!keepOriginal||!document)issue='imageError';
    }
    if(keepOriginal&&image)image.original=data;
  }
  signal.throwIfAborted();
  if(db!==store.data)return true;
  if(e.date<=now()-TTL)throw Error('Stale delivery or clock skew');
  // Keep the encrypted queue entry unacknowledged until the original fits.
  if(image?.original && roomForImage(db,image)===null)
    throw Object.assign(Error('Archive full'),{code:'archiveFull'});
  if(e.kind!=='message'||!db.seen[key]) {
    store.commit(()=>{
      expire(db);
      if(e.kind==='message') {
        const source=keepOriginal&&e.batch?{batch:e.batch,source:id}:{};
        accept(db,e.scope,{message_id:e.mid,date:e.date,fields:e.fields,...source},image,issue);
      } else {
        invalidate(db,e.scope,[e.mid],e.kind);
        db.seen[key]={at:e.date};
      }
    });
  }
  signal.throwIfAborted();
  const result=await call({op:'ack',...reference},signal);
  if(!result.stale&&!result.acked)throw Error('ACK not confirmed');
  return true;
}

function controller({call,store,decode,interval=10000,bridge}) {
  let worker=null;
  const state={running:false,lastSync:null,pilot:bridge?.pilot===true};
  let sweepAt=0;
  const status=value=>store.connection(value);
  async function run(signal) {
    let retry=1000;
    while(!signal.aborted) {
      try {
        const sweep=state.pilot&&now()>=sweepAt;
        if(sweep)sweepAt=now()+900;
        const more=await pullOne({call,store,signal,decode,keepOriginal:Boolean(bridge),sweep});
        // Wait until the backlog has drained before acting on a match.
        if(!more&&bridge&&!signal.aborted)await bridge.drain(store,signal,async()=>{
          const result=await call({op:'next'},signal);
          return result.item!==null;
        });
        if(signal.aborted)return;
        state.lastSync=now();
        store.revision++;
        status(more?'syncing':'connected');
        retry=1000;
        if(!more)await delay(interval,null,{signal});
      }catch(error) {
        if(signal.aborted)return;
        if(store.failed) {state.running=false;worker=null;status('storage');return;}
        status(error.code==='archiveFull'?'archiveFull':[401,403].includes(error.status)?'deviceAuth':error.status===404?'disabled':'retry');
        await delay(retry,null,{signal}).catch(()=>{});
        retry=Math.min(60000,retry*2);
      }
    }
  }
  function set(running) {
    if(!running) {
      worker?.abort();worker=null;
      state.running=false;
      status('stopped');
    }
    if(store.data.running!==running)store.commit(()=>{store.data.running=running;});
    if(running&&!worker&&!store.failed){
      worker=new AbortController();
      state.running=true;
      status('starting');
      void run(worker.signal);
    }
  }
  return {set,state,shutdown:()=>{worker?.abort();worker=null;state.running=false;}};
}
module.exports={channel,pullOne,controller};
