'use strict';
// Domain load simulation. No Firebase app, cloud endpoint, real credentials,
// customer database, provider calls, or network-capable receipt storage.
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {generateKeyPairSync,randomUUID}=require('node:crypto');
process.env.DM4_CBE_ACCOUNT='1000000018013';
global.fetch=async()=>{throw Error('Network disabled');};
const {ID,ACCOUNT,key,spec,binding,control,sha,deviceActor}=require('../../lib/dan-mart/policy.cjs');
const {service}=require('../../lib/dan-mart/service.cjs');
const {activationRef}=require('../../lib/cbe-auto-activation');
const {sign}=require('./relay.cjs');
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE people(id INTEGER PRIMARY KEY, route TEXT UNIQUE, phone TEXT);'+
 'CREATE TABLE docs(c TEXT, id TEXT, data TEXT, ft TEXT, PRIMARY KEY(c,id)) WITHOUT ROWID;'+
 "CREATE INDEX refs ON docs(ft) WHERE c='ticketRequests';");
const select=sql.prepare('SELECT data FROM docs WHERE c=? AND id=?');
const getData=d=>{
 const v=select.get(d.c,d.id);
 if(!v)return;
 return JSON.parse(v.data,(k,val)=>typeof val==='string'&&/^\d{4}-\d\d-\d\dT/.test(val)&&
   ['createdAt','updatedAt'].includes(k)?{toMillis:()=>Date.parse(val),toJSON:()=>val}:val);
};
const put=sql.prepare('INSERT INTO docs VALUES (?,?,?,?) ON CONFLICT(c,id) DO UPDATE SET data=excluded.data,ft=excluded.ft');
const insert=sql.prepare('INSERT INTO docs VALUES (?,?,?,?)');
const remove=sql.prepare('DELETE FROM docs WHERE c=? AND id=?');
const any=sql.prepare("SELECT 1 FROM docs WHERE c='ticketRequests' AND ft=? LIMIT 1");
let reads=0,writes=0,commits=0;
const save=(stmt,d,v)=>{writes++;stmt.run(d.c,d.id,JSON.stringify(v),v.reference||null);};
const tx={
 get(d){
   reads++;
   if(d.query)return {empty:!any.get(d.query)};
   const v=getData(d);return {exists:v!==undefined,ref:d,data:()=>v};
 },
 getAll(...a){return a.map(d=>tx.get(d));},
 create:(d,v)=>save(insert,d,v),set:(d,v)=>save(put,d,v),
 update(d,v){const old=getData(d);assert.ok(old);save(put,d,{...old,...v});},
 delete(d){writes++;remove.run(d.c,d.id);}
};
const db={collection:c=>({doc:(id=randomUUID())=>({c,id}),where:(field,op,v)=>{
  assert.deepEqual([c,field,op],['ticketRequests','reference','==']);
  return {limit:()=>({query:v})};
 }}),
 async runTransaction(fn){
   sql.exec('BEGIN');
   try{const r=await fn(tx);sql.exec('COMMIT');commits++;return r;}
   catch(e){sql.exec('ROLLBACK');throw e;}
 }};
let seed=20261223;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
const now=Date.now(),cutoff=now-86400000;
const channels=['collector','telegram','whatsapp','imo','manual'];
const keys=channels.map(()=>generateKeyPairSync('ed25519'));
const devices=keys.slice(0,4).map(({publicKey},i)=>({id:'pc'+(i+1),enabled:true,routes:i<4?{[channels[i]]:key(i)}:{},
 publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64')}));
const cfg={devices,assignments:Object.fromEntries(Array.from({length:8},(_,i)=>['demo-user'+i,channels[1+i%3]])),administrator:'demo-admin',employees:Array.from({length:8},(_,i)=>'demo-user'+i),
 active:true,installationAccepted:true,verifiedAtMs:cutoff-1000,startMs:cutoff,verifiedBinding:binding(devices[0])};
const env={VERCEL_ENV:'production',LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',CHECK_ET_API_KEY:'fixture',
 LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(cutoff).toISOString(),LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'x'.repeat(40),
 LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',DAN_MART_ROUND_4_LIVE:'true'};
const create=sql.prepare('INSERT INTO people VALUES(?,?,?)'),person=sql.prepare('SELECT * FROM people WHERE id=?');
const actor=(i,p)=>i===4?{uid:cfg.employees[p.staff]}:
 deviceActor(cfg,sign(keys[i],devices[i].id,{channel:channels[i],account:key(i),...p}));
const base=Buffer.alloc(65536,17);
Buffer.from('89504e470d0a1a0a','hex').copy(base);
let current,provider=0,proofCount=0;
const svc=service(db,{env,store:async(b,v)=>{assert.equal(sha(b),v.digest);proofCount++;},
 recognizeImage:async b=>b.subarray(8,72).toString().trim(),
 read:async row=>{assert.equal(row.digest,sha(base));return {buffer:base,mime:'image/png'};},
 verify:async input=>{
  assert.equal(input.accountNumber,ACCOUNT.number);provider++;
  if(current.category==='unresolved')throw Error('Mock timeout');
  return {verified:true,bank:'cbe',reportedBank:'cbe',verificationMethod:'official',currency:'ETB',
    status:'completed',amount:2500,receiverName:ACCOUNT.holderName,reportedTransactionNumber:current.ft,
    transactionDate:new Date(current.paidMs).toISOString(),providerDuplicate:false,providerCbeAccountCheck:true,
    strictReceiverMatchRequested:true,providerReceiverCheck:'match',providerCheckStatus:'pass',
    providerAmountCheck:'match',receiverAccountStatus:'exact_match'};
 }});
const totals={},source={},active=new Set(),times=[],peak=new Map(),bins=Array(1440).fill(0);
const plus=(o,k)=>o[k]=(o[k]||0)+1;
async function main(){
 sql.exec('BEGIN');
 for(let i=1;i<=100000;i++)create.run(i,key('synthetic',i),'07'+String(i).padStart(8,'0'));
 sql.exec('COMMIT');
 const l=db.collection('dm4Lotteries').doc(ID);
 tx.create(control(db),cfg);tx.create(l,{...spec(),status:'active'});
 tx.create(activationRef(db,ID),{enabled:true,account:ACCOUNT.number,holderKey:ACCOUNT.holderName,version:1});
 // Time compression. 20% evening burst in a 15-minute window. Ten percent
 // repeat customers. Most receipts arrive separately, in mixed order.
 const day=Array.from({length:10000},(_,i)=>{
  const minute=Math.floor(random()<.2?1080+random()*15:420+random()*960);
  bins[minute]++;
  return {i,minute};
 }).sort((a,b)=>a.minute-b.minute);
 let replay=0,parts=0,previous=null;
 const begin=performance.now();
 for(const [seq,{minute,i}] of day.entries()){
  const started=performance.now(),x=random();
  const k=x<.45?1:x<.75?2:x<.92?3:4;
  const j=(seq%100),category=j<67?'sms':j<82?'fallback':j<88?'wrong':j<92?'conflict':j<95?'unresolved':j<98?'duplicate':'incomplete';
  plus(totals,category);plus(source,channels[k]);
  const id=seq>0&&seq%10===0?1+Math.floor(random()*seq):seq+1;
  const buyer=person.get(1+((id*7919)%100000));active.add(buyer.id);
  const ft=category==='duplicate'?previous:'FT'+String(i+1).padStart(10,'0');
  if(category==='sms')previous=ft;
  const sentMs=cutoff+minute*60000,paidMs=sentMs-45000;
  current={category,ft,paidMs};
  if(['sms','wrong','conflict'].includes(category)){
   const c={reference:ft,event:key('bank',ft),cents:category==='wrong'?500000:250000,
     currency:'ETB',tail:'8013',holder:category==='conflict'?'OTHER':ACCOUNT.holderName,receiver:ACCOUNT.number,
     bankReceipt:true,state:'completed',paidMs};
   await svc.credit(actor(0,c),c);
  }
  base.fill(32,8,72);base.write('Reference '+ft+'\nAmount: ETB '+(category==='wrong'?5000:2500),8);
  const image={bytes:base.toString('base64')},name=i%2?'Demo Guest':'ሓጎስ ፈተና',phone=buyer.phone;
  let fields=[{text:'Name: '+name},{text:phone},image];
  if(i%2)fields.reverse();
  if(k===4||i%4===0)fields=[{...image,text:'Name: '+name+', '+phone}];
  if(category==='incomplete')fields=[{text:'Name: '+name}];
  let record;
  for(const [n,f] of fields.entries()){
   const p={...f,route:key(buyer.route,category==='incomplete'?'pending':'direct'),message:'e'+i+'_'+n,sentMs,staff:i%8};
   const sender=actor(k,p);record=await svc.receive(sender,p);parts++;
   if(seq%20===0&&n===0){assert.equal((await svc.receive(sender,p)).id,record.id);replay++;}
  }
  const approved=['sms','fallback'].includes(category);
  assert.equal(record.state,approved?'approved':category==='incomplete'?'incomplete':'review',category+' '+seq);
  const row=getData({c:'dm4Orders',id:record.id});
  assert.equal(row.names[0],name);
  if(approved){assert.equal(row.phones[0],phone);assert.equal(row.reference,ft);}
  times.push(performance.now()-started);
  peak.set(minute,(peak.get(minute)||0)+times.at(-1));
 }
 const elapsed=performance.now()-begin;
 times.sort((a,b)=>a-b);const percentile=q=>Number(times[Math.floor(times.length*q)].toFixed(2));
 const inventory=sql.prepare("SELECT count(*) n,count(distinct json_extract(data,'$.number')) uniqueN FROM docs WHERE c='dm4Tickets'").get();
 const claims=sql.prepare("SELECT count(*) n FROM docs WHERE c='paymentClaims'").get().n;
 assert.equal(inventory.n,8200);assert.equal(inventory.n,inventory.uniqueN);assert.equal(claims,inventory.n);
 assert.equal(getData(l).nextTicketNumber,8201);assert.equal(provider,1800);
 console.log(JSON.stringify({mode:'isolated SQLite, virtual day, serial service calls, simulated OCR and bank',customers:sql.prepare('SELECT count(*) n FROM people').get().n,
   distinctActive:active.size,requests:day.length,parts,replays:replay,source,totals,claims,uniqueTickets:inventory.uniqueN,
   provider,proofCount,peakMinute:Math.max(...bins),elapsedSeconds:+(elapsed/1000).toFixed(2),
   localRequestsPerSecond:Math.floor(1e7/elapsed),milliseconds:{p50:percentile(.5),p95:percentile(.95),p99:percentile(.99)},
   reads,writes,commits,maxRssMiB:Math.round(process.resourceUsage().maxRSS/1024)},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>sql.close());
