'use strict';
// Exercise the installed loopback service without a browser profile or orders.
const path=require('node:path'),assert=require('node:assert/strict');
const kit=path.join(process.env.LOCALAPPDATA,'YOAS-Test-Round-4/program');
const {home,base,loginKey,health,ticket}=require(path.join(kit,'server.cjs'));
const {randomBytes}=require('node:crypto');
async function main(){
 const key=loginKey(home()),nonce=randomBytes(16).toString('hex');
 const response=await fetch(base+'/health',{headers:{'X-Worker-Check':nonce},redirect:'error'});
 assert.equal((await response.json()).signature,health(key,nonce));
 async function post(input,session=''){
   const r=await fetch(base+'/api',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',
     Origin:base,'X-Yoas-Session':session},body:JSON.stringify(input)});
   assert.equal(r.status,200);return r.json();
 }
 const {session}=await post({op:'open',ticket:ticket(key)});
 const state=await post({op:'state'},session);
 assert.equal(state.mode,'practice');assert(state.channels.every(c=>!c.enabled));
 assert.equal(state.counts.tickets,0);assert.equal(state.counts.queued,0);assert.equal(state.orders.length,0);
 assert.equal(state.counts.credits,3);
 console.log('Verified signed worker, empty Practice inbox, three fictional credits and all four links stopped.');
 if(process.argv[2]==='--close-before-handoff'){
   assert((await post({op:'shutdown',mode:state.mode},session)).closing);
   console.log('Verified orderly shutdown before handoff.');
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
