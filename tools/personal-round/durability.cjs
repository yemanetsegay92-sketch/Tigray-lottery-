'use strict';
const {fork}=require('node:child_process');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const kit=path.resolve(process.argv[2]||'test-artifacts/personal-kit');
const {system,card,refs}=require(path.join(kit,'engine.cjs'));
const {create,base,port}=require(path.join(kit,'server.cjs'));
const {once}=require('node:events');
const root=process.argv[3]||fs.mkdtempSync(path.join(os.tmpdir(),'y4-power-'));
const test={op:'message',route:'f'.repeat(64),message:'durable',text:'Name: Guest Sample, 0700000001',
  stable:true,bytes:card('whatsapp').toString('base64')};
async function child(){
 const s=system(root,'practice');await s.seed();s.enqueue('telegram',{...test,sentMs:Date.now()});
 if(process.argv[4]==='after'){
   const remove=s.db.remove;
   s.db.remove=(c,id)=>{if(c==='work')return;return remove(c,id);};
   // Simulate a crash just after a committed ticket but before durable queue acknowledgement.
   const list=s.db.list;let available=true;
   s.db.list=c=>{
     if(c==='work'&&!available)return [];
     if(c==='work')available=false;
     return list(c);
   };
   await s.drain();assert.equal(s.counts().tickets,1);
 }
 process.send('durable');
 setInterval(()=>{},10000);
}
async function kill(stage){
 const p=fork(__filename,[kit,root,stage],{execArgv:['--no-warnings'],windowsHide:true,stdio:['ignore','inherit','inherit','ipc']});
 const dead=once(p,'exit');await Promise.race([once(p,'message'),dead.then(()=>{throw Error('child failed');})]);
 p.kill('SIGKILL');await dead;
}
async function main(){
 try{
   await kill('before');
   let s=system(root,'practice');
   assert.equal(s.counts().queued,1);assert.equal(s.counts().tickets,0);await s.drain();
   assert.equal(s.counts().tickets,1);const label=s.orders()[0].ticket;s.close();
   console.log('Interrupted after enqueue. Recovered and issued once.');
   const fresh=fs.mkdtempSync(path.join(root,'second-'));
   // Start a second clean worker to exercise death in the commit-to-ack gap.
   const p=fork(__filename,[kit,fresh,'after'],{execArgv:['--no-warnings'],windowsHide:true,stdio:['ignore','inherit','inherit','ipc']});
   const dead=once(p,'exit');await Promise.race([once(p,'message'),dead.then(()=>{throw Error('child failed');})]);
   p.kill('SIGKILL');await dead;
   s=system(fresh,'practice');assert.equal(s.counts().queued,1);const was=s.orders()[0].ticket;
   await s.recover();await s.drain();
   assert.equal(s.orders()[0].ticket,was);assert.equal(s.counts().claims,1);assert.equal(s.counts().queued,0);
   s.close();
   console.log('Interrupted after ticket commit. No extra claim or ticket.');
   s=system(root,'practice');
   s.enqueue('imo',{...test,message:'repeat',sentMs:Date.now()});await s.drain();
   assert.equal(s.counts().tickets,1);assert.equal(s.orders()[1].ticket,label);
   assert(s.orders()[0].notes.includes('duplicate_evidence'));s.close();
   console.log('Cross-channel duplicate held after restart.');
   const app=await create(root);await new Promise((ok,no)=>app.server.on('error',no).listen(port,'127.0.0.1',ok));
   try{
     const post=(body,token='',origin=base,url='/api')=>fetch(base+url,{method:'POST',
       headers:{'Content-Type':'application/json','Origin':origin,'X-Yoas-Session':token},body:JSON.stringify(body)});
     const login={op:'open',ticket:app.login()};
     assert.equal((await post({op:'state'})).status,403);
     assert.equal((await post(login,'','https://invalid.example')).status,403);
     const token=(await (await post(login)).json()).session;assert(token);
     assert.equal((await post(login)).status,403);
     assert.equal((await post({op:'state'},token)).status,200);
     assert.equal((await post({op:'bind',channel:'telegram'},'','chrome-extension://'+'a'.repeat(32),'/reader')).status,403);
     assert.equal((await post({op:'start',ch:'collector',mode:'practice'},token)).status,403);
     assert.equal((await post({op:'manual',mode:'personal',text:'Name: Demo Guest',bytes:''},token)).status,403);
     console.log('Session, origin, replay, wrong collector and workspace guards passed.');
   }finally{await new Promise(ok=>app.server.close(ok));}
 }finally{
   if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('y4-power-'))
      fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
 }
}
(process.send?child:main)().catch(e=>{console.error(e);process.exitCode=1;});
