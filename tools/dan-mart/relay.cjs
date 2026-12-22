'use strict';
// Windows-only production entry point. Provisioning creates a NEW credential
// namespace. No key or queue files from installed YOAS products are copied.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {device}=require('../yoas-desktop/app/device.cjs');
const {checkpoint}=require('../yoas-desktop/app/store.cjs');
const {fresh}=require('../yoas-desktop/app/inbox.cjs');
const {channel}=require('../yoas-desktop/app/sync.cjs');
const ID='dan-mart-round-4',HOST='127.0.0.1:49749';
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
const freshCode=()=>crypto.randomBytes(8).toString('hex');
const requireTrue=v=>{if(!v)throw Error('Invalid workstation configuration or event');};
function keys(root,enroll){
  const seed=device(path.join(root,'identity'),enroll);
  const file=path.join(root,'station.sealed');
  const key=crypto.hkdfSync('sha256',seed,ID,'station-seal-v1',32);
  if(enroll&&!fs.existsSync(file)){
    const pair=crypto.generateKeyPairSync('ed25519');
    const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
    const encrypted=Buffer.concat([c.update(pair.privateKey.export({format:'der',type:'pkcs8'})),c.final()]);
    fs.writeFileSync(file,Buffer.concat([iv,c.getAuthTag(),encrypted]),{flag:'wx',flush:true});
  }
  const buf=fs.readFileSync(file),dec=crypto.createDecipheriv('aes-256-gcm',key,buf.subarray(0,12));
  dec.setAuthTag(buf.subarray(12,28));
  const privateKey=crypto.createPrivateKey({key:Buffer.concat([dec.update(buf.subarray(28)),dec.final()]),format:'der',type:'pkcs8'});
  return {seed,privateKey,publicKey:crypto.createPublicKey(privateKey).export({type:'spki',format:'der'}).toString('base64')};
}
function sign(pair,device,payload,at=Date.now()){
  const signature=crypto.sign(null,Buffer.from(JSON.stringify([ID,device,at,payload])),pair.privateKey).toString('base64');
  return {action:'dan-mart',lotteryId:ID,device,at,payload,signature};
}
async function transmit(packet){
  const response=await fetch('https://www.tigraylottery.com/api/admin/approvals',{
    method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(packet),signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error('Delivery refused '+response.status);
  requireTrue((await response.json()).ok===true);
}
function outbox(disk,config,pair,send=transmit){
  let entries=disk.load().pending||[],busy=false;
  const save=next=>{
    disk.save({...fresh(),pending:next});
    entries=next;
  };
  const expire=()=>{
    let changed=false;
    const clean=entries.map(item=>{
      const p=item.payload;
      if(p.op!=='message'||Date.now()-Math.min(item.created,p.sentMs||item.created)<86400000)return item;
      changed=true;
      return {...item,payload:{op:'gap',channel:p.channel,account:p.account,message:item.id,problem:'unsubmitted'}};
    });
    if(changed)save(clean);
  };
  expire();
  const enqueue=(channel,event)=>{
    const account=config.routes[channel];
    requireTrue(/^[a-f0-9]{64}$/.test(account)&&['telegram','whatsapp','imo','collector'].includes(channel));
    const payload={...event,account,channel,...(event.op==='heartbeat'?{backlog:entries.filter(x=>x.payload.op!=='heartbeat').length}:{})};
    const id=digest(JSON.stringify(payload));
    if(entries.some(e=>e.id===id))return;
    const next=entries.filter(e=>!(e.payload.channel===channel&&e.payload.op==='heartbeat'&&event.op==='heartbeat'));
    requireTrue(next.length<1500);
    save([...next,{id,payload,created:Date.now()}]);
  };
  async function flush(){
    if(busy)return;
    busy=true;
    try{
      // After power loss a repeated delivery has the same source ID and FT.
      // Never dispatch an old queue under another channel registration.
      expire();
      while(entries.length){
        const item=entries.find(x=>x.payload.channel==='collector')||entries[0],p=item.payload;
        requireTrue(config.routes[p.channel]===p.account);
        await send(sign(pair,config.id,p));
        save(entries.filter(e=>e.id!==item.id));
      }
    }finally{busy=false;}
  }
  return {enqueue,flush,count:()=>entries.length};
}
function receiver(config,queue,codes){
  const tokens=new Map(),pulse=new Map();
  function receive(origin,m){
    const ch=m.channel;
    requireTrue(['whatsapp','imo','collector'].includes(ch)&&config.routes[ch]&&
      /^[a-p]{32}$/.test(config.extensions[ch])&&origin==='chrome-extension://'+config.extensions[ch]);
    if(m.op==='bind'){
      requireTrue(codes[ch]&&m.code===codes[ch]&&typeof m.instance==='string'&&typeof m.binding==='string');
      delete codes[ch];
      const token=crypto.randomBytes(32).toString('hex');
      tokens.set(ch,{token,instance:m.instance,binding:m.binding});
      return {token};
    }
    const session=tokens.get(ch);
    requireTrue(session&&session.token===m.token&&session.binding===m.binding&&session.instance===m.instance);
    if(m.op==='stop'){tokens.delete(ch);queue.enqueue(ch,{op:'heartbeat',online:false});return {stop:true};}
    if(!pulse.has(ch)||Date.now()-pulse.get(ch)>30000||Number.isInteger(m.visibleUnread)){
      queue.enqueue(ch,{op:'heartbeat',...(ch==='collector'&&m.accountHash?{accountHash:m.accountHash,tail:m.tail}:{}),online:m.online===true,unread:m.unread??null});
      pulse.set(ch,Date.now());
    }
    if(ch==='collector'){
      if(m.op==='credit'||m.op==='gap'){
        requireTrue(m.event?.op===m.op);
        queue.enqueue(ch,m.event);
      }
      else requireTrue(m.op==='pulse');
    }else if(m.op==='unread'){
      requireTrue(/^[a-f0-9]{64}$/.test(m.route)&&/^[a-f0-9-]{36}$/.test(m.message)&&
        Number.isInteger(m.count)&&m.count>0&&m.count<=9999&&Number.isInteger(m.position)&&m.position>0);
      queue.enqueue(ch,{op:'gap',problem:'unread',message:m.message,route:m.route,
        count:m.count,position:m.position,stable:m.stable===true});
    }else if(m.op==='event'){
      const p=m.part;
      requireTrue(/^[a-f0-9]{64}$/.test(m.route)&&/^[a-f0-9]{64}$/.test(p.id)&&Number.isSafeInteger(p.sentMs));
      queue.enqueue(ch,{op:'message',route:m.route,message:p.id,text:p.text||'',bytes:p.bytes||'',
        error:!!p.error,stable:p.stable===true,sentMs:p.sentMs});
    }else requireTrue(['focus','pulse','detach'].includes(m.op));
    return {state:'queued'};
  }
  receive.permitted=origin=>Object.values(config.extensions||{}).some(id=>/^[a-p]{32}$/.test(id)&&origin==='chrome-extension://'+id);
  return receive;
}
function server(receive){
  return http.createServer(async(req,res)=>{
    try{
      requireTrue(req.headers.host===HOST&&req.url==='/reader'&&receive.permitted(req.headers.origin));
      res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
      res.setHeader('Vary','Origin');
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'});res.end();return;
      }
      requireTrue(req.method==='POST'&&
        req.headers['content-type']==='application/json'&&Number(req.headers['content-length'])<=950000);
      const parts=[];let size=0;
      for await(const b of req){size+=b.length;requireTrue(size<=950000);parts.push(b);}
      const result=receive(req.headers.origin,JSON.parse(Buffer.concat(parts)));
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(result));
    }catch{res.writeHead(403);res.end();}
  });
}
async function telegram(call,queue){
  const ac=new AbortController(),read=body=>call({...body,scope:ID},ac.signal);
  const {item}=await read({op:'next'});
  if(!item)return false;
  const {box,id,version,event:e}=item;
  requireTrue(/^[a-f0-9]{64}$/.test(e.scope)&&Number.isSafeInteger(e.mid)&&e.mid>0&&
    Number.isSafeInteger(e.date)&&Number.isInteger(e.count)&&e.count>=0&&e.count<=16);
  const tag={box,id,version},chunks=[];
  for(let index=0;index<e.count;index++){
    const c=await read({...tag,op:'chunk',index});
    if(c.stale)return true;
    const b=Buffer.from(c.bytes,'base64');requireTrue(b.length<=500000);chunks.push(b);
  }
  const b=Buffer.concat(chunks);
  if(e.count)requireTrue(digest(b)===e.digest);
  const max=b.subarray(0,5).toString()==='%PDF-'?2097152:430080;
  queue.enqueue('telegram',{op:'message',route:e.scope,message:String(e.mid),sentMs:e.date*1000,
    fields:e.fields||null,bytes:b.length<=max?b.toString('base64'):'',error:e.kind!=='message'||b.length>max});
  // Never acknowledge Telegram before durable local storage succeeds.
  const ack=await read({...tag,op:'ack'});requireTrue(ack.acked||ack.stale);
  return true;
}
async function pairSource(root){
 const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
 try{
  const code=(await rl.question('Private source code from General Manager: ')).trim().toUpperCase();
  requireTrue(/^PC[1-4]-[A-F0-9]{32}$/.test(code));
  const id=code.slice(0,3).toLowerCase(),file=path.join(root,'station.json');
  const pair=keys(root,true),publicKey=pair.publicKey;
  if(fs.existsSync(file))requireTrue(JSON.parse(fs.readFileSync(file,'utf8')).id===id);
  const extension=id==='pc2'?'':(await rl.question(id==='pc1'?'Collector extension ID: ':'Reader extension ID (not Operator): ')).trim();
  const payload={op:'source-pair',code,publicKey,extension};
  if(id==='pc2')payload.digest=digest(device(path.join(root,'telegram'),true));
  const packet={...sign(pair,id,payload),action:'dm4-pair-source'};
  const r=await fetch('https://www.tigraylottery.com/api/admin/approvals',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify(packet),signal:AbortSignal.timeout(30000)});
  const {config}=await r.json();
  requireTrue(r.ok&&config.id===id&&config.publicKey===publicKey&&config.lotteryId===ID);
  fs.writeFileSync(file+'.new',JSON.stringify(config),{flush:true});
  fs.renameSync(file+'.new',file);
  console.log(id,'Verify with manager:',digest(publicKey).slice(0,16));
 }finally{rl.close()}
}
function start(){
  const root=path.join(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4');
  const mode=process.argv[2];
  if(mode==='--pair')return pairSource(root).catch(()=>{console.error('Check source code, extension ID and PC. Request a new code if needed.');process.exitCode=1});
  requireTrue(['--enroll','--run','--telegram-enroll','--stop'].includes(mode));
  const stop=path.join(root,'stop.request');
  if(mode==='--stop'){
    if(fs.existsSync(root))fs.writeFileSync(stop,String(Date.now()));
    console.log('Stop requested for this Windows user. The online dashboard stays available.');return;
  }
  if(mode==='--telegram-enroll'){
    // A separate credential for the dedicated mailbox. Report its digest only.
    console.log('Telegram pairing SHA-256',digest(device(path.join(root,'telegram'),true)));return;
  }
  const pair=keys(root,mode==='--enroll');
  if(mode==='--enroll'){console.log('Station public key',pair.publicKey);return;}
  const config=JSON.parse(fs.readFileSync(path.join(root,'station.json'),'utf8').replace(/^\uFEFF/,''));
  requireTrue(config.lotteryId===ID&&config.authorized===true&&config.publicKey===pair.publicKey&&
    /^pc[1-4]$/.test(config.id)&&Object.keys(config.routes).length===1&&Object.hasOwn(config.routes,{pc1:'collector',pc2:'telegram',pc3:'whatsapp',pc4:'imo'}[config.id])&&Object.keys(config.routes).every(ch=>/^[a-f0-9]{64}$/.test(config.routes[ch])));
  const q=outbox(checkpoint(path.join(root,'spool'),pair.seed),config,pair);
  const codes={};
  const warn=()=>console.error('Delivery paused. Check enrollment, connection and the shared inbox. Pending',q.count());
  const run=()=>{
    const started=Date.now();
    setInterval(()=>{
      if(fs.existsSync(stop)&&Number(fs.readFileSync(stop,'utf8'))>=started){
        console.log('Relay stopped. Pending records remain encrypted for the next start.');process.exit(0);
      }
    },500);
    for(const ch of Object.keys(config.routes)){
      if(ch==='telegram'){
        const call=channel(device(path.join(root,'telegram'),false));
        let last=0;
        const sync=async()=>{
          let wait=5000;
          try{
            if(await telegram(call,q))wait=100;
            if(Date.now()-last>30000){q.enqueue(ch,{op:'heartbeat',online:true});last=Date.now();}
          }catch{warn();wait=15000;}
          setTimeout(sync,wait);
        };
        void sync();
      }else{
        codes[ch]=freshCode();console.log(ch,'one-time local pairing',codes[ch]);
      }
    }
    let failures=0;
    const drain=async()=>{
      try{await q.flush();if(failures)console.log('Station delivery recovered.');failures=0;}
      catch{failures++;warn();}
      setTimeout(drain,Math.min(30000,3000*2**Math.min(failures,4)));
    };
    void drain();
    console.log('Dan Mart relay running. Press Ctrl+C to stop. Pending',q.count());
  };
  // A second process cannot open the queue for delivery.
  server(receiver(config,q,codes)).listen(49749,'127.0.0.1',run);
}
if(require.main===module)start();
module.exports={keys,sign,outbox,receiver,server,telegram};
