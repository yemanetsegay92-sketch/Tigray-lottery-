'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {system,channels,nonce,card}=require('./engine.cjs');
const {assert,ID}=require('./db.cjs');
const {device}=require('./app/device.cjs');
const port=49751,host='127.0.0.1:'+port,base='http://'+host;
const home=()=>path.join(process.env.LOCALAPPDATA,ID);
const extension=dir=>crypto.createHash('sha256').update(path.resolve(dir).replace(/^[a-z]/,v=>v.toUpperCase()),'utf16le')
 .digest('hex').slice(0,32).split('').map(c=>String.fromCharCode(97+parseInt(c,16))).join('');
const loginKey=root=>device(path.join(root,'desk'),true);
const health=(key,challenge)=>crypto.createHmac('sha256',key).update('worker|'+challenge).digest('hex');
const tokenFor=(key,value)=>crypto.createHmac('sha256',key).update('open|'+value).digest('hex');
function ticket(key){const v=Date.now()+'.'+nonce();return v+'.'+tokenFor(key,v);}
const checkHash=(a,b)=>typeof a==='string'&&/^[0-9a-f]{64}$/.test(a)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const assets={'/':'index.html','/desk.js':'desk.js','/desk.css':'desk.css'};
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript'};
async function create(root=home(),dirs={}){
  const auth=loginKey(root),sessions=new Map(),used=new Set(),connections={};
  const reader=extension(dirs.reader||path.join(__dirname,'reader'));
  const collector=extension(dirs.collector||path.join(process.env.USERPROFILE,'Downloads/YOAS-CBE-PC/extension'));
  let modes={},engine,stopping=false,exclusive=false;
  const reset=ch=>connections[ch]={enabled:false};
  channels.forEach(reset);
  async function use(mode){
    assert(!exclusive&&!channels.some(ch=>connections[ch].enabled)&&['practice','personal'].includes(mode));
    assert(!engine?.busy());
    exclusive=true;
    try{
      if(!modes[mode]){
        const s=system(root,mode);
        if(mode==='practice')await s.seed();
        await s.recover();modes[mode]=s;
      }
      engine=modes[mode];void engine.drain();
    }finally{exclusive=false;}
  }
  await use('practice');
  // Drain a previously enrolled outbox on restart under its original key.
  // Browser links always start stopped and never change workspace silently.
  if(fs.existsSync(path.join(root,'personal','orders.sqlite'))){
    const s=system(root,'personal');modes.personal=s;await s.recover();await s.drain();
  }
  const source=ch=>'chrome-extension://'+(ch==='collector'?collector:reader);
  const status=ch=>{
    const c=connections[ch],now=Date.now();
    return {ch,enabled:c.enabled,code:c.until>now?c.code:undefined,at:c.last||0,unread:c.unread,
      status:!c.enabled?'Stopped':!c.token?(c.until>now?'Pair now':'Code expired'):
        !c.last?'Paired · waiting':now-c.last>(ch==='collector'?95000:20000)?'No heartbeat':
        !c.online?'Offline':ch==='collector'?'Connected':c.route?'Connected':'Waiting for chat'};
  };
  function link(origin,m){
    const ch=m.channel;
    assert(channels.includes(ch)&&origin===source(ch));
    const c=connections[ch];
    assert(c.enabled&&!exclusive&&engine.ready());
    if(m.op==='bind'){
      assert(c.code&&c.until>Date.now()&&m.code===c.code&&typeof m.binding==='string'&&m.binding.length<=80&&
        typeof m.instance==='string'&&m.instance.length<=80);
      if(ch==='collector'){
        assert(engine.mode==='personal'&&engine.tail()===m.tail);
        const binding=engine.db.read('settings','collector');
        if(binding)assert(binding.hash===m.binding);
        else engine.db.write('settings','collector',{hash:m.binding});
      }
      delete c.code;c.token=nonce()+nonce();c.binding=m.binding;c.instance=m.instance;
      return {token:c.token,key:ch==='collector'?engine.proofKey():undefined};
    }
    assert(c.token&&m.token===c.token&&c.instance===m.instance&&c.binding===m.binding);
    if(m.op==='stop'){reset(ch);return {stop:true};}
    c.last=Date.now();c.online=m.online===true;
    if(Number.isInteger(m.unread))c.unread=m.unread;
    const valid=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
    if(ch==='collector'){
      if(m.op!=='pulse'){
        const e=m.event;
        assert(e?.op===m.op);
        if(m.op==='credit'){
          assert(valid(e.event)&&e.tail===engine.tail()&&/^FT[A-Z0-9]{8,30}$/.test(e.reference)&&
            e.currency==='ETB'&&Number.isSafeInteger(e.cents)&&e.cents>0&&typeof e.envelope==='string'&&e.envelope.length<3000);
          engine.enqueue(ch,{op:e.op,reference:e.reference,tail:e.tail,event:e.event,cents:e.cents,currency:e.currency,
            envelope:e.envelope,conflict:e.conflict===true});
        }else{
          assert(m.op==='gap'&&valid(e.message)&&['v2_pending','missed','unsubmitted'].includes(e.problem));
          engine.enqueue(ch,{op:'gap',message:e.message,problem:e.problem});
        }
      }
    }else if(m.op==='unread'){
      assert(typeof m.message==='string'&&/^[a-f0-9-]{36}$/.test(m.message)&&Number.isInteger(m.count)&&Number.isInteger(m.position));
      engine.enqueue(ch,{op:'gap',message:m.message,count:m.count,position:m.position,problem:'unread'});
    }else if(m.op==='focus'){
      assert(valid(m.route));c.route=m.route;
    }else if(['pulse','detach'].includes(m.op)){
      if(!Number.isInteger(m.visibleUnread))c.route=null;
    }else if(m.op==='draft'){
      assert(c.route&&m.route===c.route);
      const match=engine.orders().find(x=>x.channel===ch&&x.route===c.route&&x.stable&&x.draft&&x.id===c.requested);
      return {draft:match?.draft||''};
    }else{
      const p=m.part;
      assert(m.op==='event'&&c.route&&m.route===c.route&&valid(p.id)&&Number.isSafeInteger(p.sentMs)&&
        (!p.text||typeof p.text==='string'&&p.text.length<=320)&&(!p.bytes||typeof p.bytes==='string'&&p.bytes.length<=573440));
      engine.enqueue(ch,{op:'message',route:m.route,message:p.id,text:p.text||'',bytes:p.bytes||'',
        error:!!p.error,stable:p.stable===true,sentMs:p.sentMs});
    }
    void engine.drain();return {state:'queued'};
  }
  function state(){
    return {mode:engine.mode,ready:engine.ready(),counts:engine.counts(),tail:engine.mode==='personal'?engine.tail():null,
      channels:channels.map(status),orders:engine.orders().map(r=>{
        const c=connections[r.channel];
        const open=r.stable&&c?.route===r.route&&status(r.channel).status==='Connected';
        return {...r,route:r.route?.slice(0,10),open:!!open};
      }),gaps:engine.gaps(),readerPath:dirs.reader||path.join(__dirname,'reader')};
  }
  async function control(m,token){
    const {op,ch}=m;
    if(op==='open'){
      assert(typeof m.ticket==='string'&&m.ticket.length<160&&!used.has(m.ticket));
      const [time,id,sig]=m.ticket.split('.');
      assert(Math.abs(Date.now()-Number(time))<45000&&checkHash(sig,tokenFor(auth,time+'.'+id))&&m.ticket===time+'.'+id+'.'+sig);
      used.add(m.ticket);
      const session=nonce()+nonce();sessions.set(session,Date.now()+8*3600000);
      return {session};
    }
    assert(sessions.get(token)>Date.now()&&!stopping&&!exclusive);
    if(op==='state')return state();
    assert(m.mode===engine.mode);
    if(op==='switch')await use(m.target);
    else if(op==='configure'){
      assert(engine.mode==='personal'&&m.confirm===true&&m.number===m.again);
      engine.config(m.number,m.holder);
    }else if(op==='start'||op==='stop'){
      assert(channels.includes(ch)&&engine.ready()&&(ch!=='collector'||engine.mode==='personal'));
      reset(ch);
      if(op==='start')connections[ch]={enabled:true,code:nonce().slice(0,16),until:Date.now()+300000};
     }else if(op==='prepare'){
      const row=engine.orders().find(r=>r.id===m.id);
      assert(row?.draft&&row.stable&&connections[row.channel]?.route===row.route&&status(row.channel).status==='Connected');
      connections[row.channel].requested=row.id;
    }else if(op==='file'){
      assert(engine.mode==='practice');return {bytes:card(m.ch).toString('base64')};
    }else if(op==='manual'){
      assert(engine.ready()&&typeof m.text==='string'&&m.text.length<=300&&typeof m.bytes==='string'&&
        m.bytes.length<=573440&&(m.text||m.bytes));
      const attach=m.id?{id:m.id,at:m.at}:null;
      if(attach)assert(engine.orders().some(r=>r.id===attach.id&&r.state==='incomplete'&&r.at===attach.at));
      engine.enqueue('manual',{op:'message',message:nonce(),attach,text:m.text,bytes:m.bytes,sentMs:Date.now()});
      void engine.drain();
    }else if(op==='rehearse'){
      assert(engine.mode==='practice'&&!engine.busy()&&!channels.some(ch=>connections[ch].enabled));
      for(const ch of ['telegram','whatsapp','imo','manual']){
        const text=ch==='imo'?'ስመይ ሓጎስ ፈተና':'Name: Demo Guest';
        const photo={bytes:card(ch).toString('base64')};
        const route=engine.db.h('rehearse'+ch);
        const fields=ch==='manual'?[{text:text+', 0700000004',...photo}]:ch==='whatsapp'?
          [photo,{text:'0700000001'},{text}]:[{text},{text:ch==='imo'?'0700000002':'0700000003'},photo];
        fields.forEach((f,i)=>engine.enqueue(ch,{op:'message',...f,route,message:'demo'+i,
          stable:true,sentMs:engine.db.read('settings','receiver').cutoff+1000}));
      }
      void engine.drain();
    }else if(op==='shutdown'){
      assert(!engine.busy());stopping=true;channels.forEach(reset);setImmediate(()=>server.close());
      return {closing:true};
    }else throw Error();
    return state();
  }
  const server=http.createServer(async(req,res)=>{
    const reply=(status,data,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
      res.end(type==='application/json'?JSON.stringify(data):data);
    };
    try{
      assert(req.headers.host===host&&!stopping);
      if(req.method==='GET'&&Object.hasOwn(assets,req.url)){
        const file=assets[req.url];return reply(200,fs.readFileSync(path.join(__dirname,file)),types[path.extname(file)]);
      }
      if(req.method==='GET'&&req.url==='/health'){
        const challenge=req.headers['x-worker-check'];
        assert(typeof challenge==='string'&&/^[a-f0-9]{32}$/.test(challenge));
        return reply(200,{app:ID,signature:health(auth,challenge)});
      }
      const origin=req.headers.origin;
      if(req.url==='/reader'){
        assert(channels.some(ch=>origin===source(ch)));
        res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
        if(req.method==='OPTIONS'){
          res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'});res.end();return;
        }
      }else assert(req.url==='/api'&&origin===base);
      assert(req.method==='POST'&&req.headers['content-type']==='application/json'&&Number(req.headers['content-length'])<=700000);
      let size=0;const chunks=[];
      for await(const b of req){size+=b.length;assert(size<=700000);chunks.push(b);}
      const m=JSON.parse(Buffer.concat(chunks));
      const data=req.url==='/reader'?link(origin,m):await control(m,req.headers['x-yoas-session']);
      reply(200,data);
    }catch{reply(403,{error:'Request refused. Check the pairing, receiver and current workspace.'});}
  });
  const sweep=setInterval(()=>{
    if(exclusive)return;
    for(const s of Object.values(modes))if(!s.busy())
      for(const x of s.db.list('proof'))if(Date.now()-x.at>=86400000)s.db.remove('proof',x.id);
    for(const [k,end] of sessions)if(end<Date.now())sessions.delete(k);
    for(const t of used)if(Number(t.split('.')[0])+60000<Date.now())used.delete(t);
  },300000);
  server.on('close',()=>{clearInterval(sweep);for(const s of Object.values(modes))s.close();});
  return {server,engine:()=>engine,login:()=>ticket(auth),status};
}
module.exports={home,create,ticket,loginKey,base,port,extension,health};
if(require.main===module){
  // Only the holder of the sign-in mutex opens the encrypted database.
  const net=require('node:net'),lock=net.createServer(c=>c.end());
  lock.on('error',()=>process.exit(1));
  lock.listen(49752,'127.0.0.1',async()=>{
    const app=await create();
    app.server.on('close',()=>lock.close());
    app.server.listen(port,'127.0.0.1');
  });
}
