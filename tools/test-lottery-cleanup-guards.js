#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const api = fs.readFileSync('api/admin/approvals.js','utf8');
const checkout = fs.readFileSync('api/customer/create-request.js','utf8');
const ui = fs.readFileSync('admin/js/general.js','utf8');
const html = fs.readFileSync('admin/general.html','utf8');
function includes(text, pattern, description) {
  assert.match(text, pattern, description);
}
includes(api, /profile\.role !== 'generalAdmin'/, 'Only general admin may clean up');
includes(api, /body\.confirm !== 'DELETE ' \+ lotteryId/, 'Exact lottery ID required');
includes(api, /body\.acceptIrreversible !== true/, 'Irreversible deletion confirmation required');
includes(api, /cleanupInProgress:true, cleanupPhase:'requests', status:'closed'/, 'Close the lottery before deleting');
assert.doesNotMatch(api, /CLEANUP_DAILY_DELETE_LIMIT/, 'No artificial per-day delete limit');
includes(api, /const batch = db\.batch\(\);/, 'Delete in small Firebase batches');
includes(api, /await batch\.commit\(\)/, 'Await each delete batch');
includes(api, /auditLogs:'auditLogs'/, 'Delete old lottery audit entries');
includes(api, /autoPayments:'autoPaymentQueue'/, 'Delete the queued automatic payments');
includes(api, /autoPayments,notifications,admins,audit/, 'Verify queue is drained before removing lottery');
includes(api, /where\('lotteryId','==',lotteryId\)/, 'Scope deletions to selected lottery');
includes(api, /db\.collection\('publicStatus'\)\.doc\(phoneHash\)\.collection\('requests'\)\.doc\(item\.id\)/, 'Remove linked public request');
includes(api, /phase === 'finalProofs' \|\| phase === 'incomingProofs'/, 'Sweep finalized and incoming Storage files');
includes(api, /FieldValue\.arrayRemove\(lotteryId\)/, 'Remove lottery from admin assignments');
includes(api, /action:'fullLotteryCleanup'/, 'Keep an audit entry for deletion');
includes(api, /if \(lottery\.cleanupInProgress === true\)/, 'Block approval during cleanup');
includes(api, /selectedLottery\.data\(\)\.cleanupInProgress === true/, 'Block rejection during cleanup');
includes(checkout, /currentLottery\.data\(\)\.cleanupInProgress === true/, 'Prevent late checkouts from creating data');
includes(ui, /'lottery-cleanup-preview'/, 'Show confirmation preview');
includes(ui, /'lottery-cleanup-start'/, 'Start confirmed cleanup');
includes(ui, /'lottery-cleanup-step'/, 'Support resumable cleanup');
includes(ui, /autoResumeCleanupOnLoad\(\)/, 'Resume after reload');
includes(html, /id="deleteAllLotteries"/, 'Show bulk cleanup button');
includes(ui, /'lottery-cleanup-preview', id/, 'Bulk preview every lottery before confirmation');
includes(ui, /'DELETE ALL '\+ids\.length\+' LOTTERIES'/, 'Require exact bulk deletion phrase');
includes(ui, /'lottery-cleanup-start', p\.lotteryId/, 'Close each selected lottery before bulk deletion');
includes(ui, /await removeLottery\(id, true\)/, 'Reuse resumable safe cleanup for each lottery');
includes(ui, /if \(!completed\) throw new Error/, 'Stop bulk deletion on unfinished cleanup');
includes(ui, /await new Promise\(resolve=>setTimeout\(resolve,waitMs\)\)/, 'Automatic cooldown without repeated clicks');
includes(ui, /e\.status !== 429 && e\.status !== 503/, 'Retry real Firebase quota pressure');
assert.doesNotMatch(ui, /await deleteDoc\(doc\(db,'lotteries',id\)\)/, 'Old orphan-producing deletion removed');
console.log('Cleanup authorization, lifecycle and safety checks passed');


// Lightweight request-level tests: no Firebase credentials, network or writes.
// Simulate the full General Admin API handler using in-memory Firestore stubs.
const vm = require('node:vm');
let lottery = {name:'Sandbox only',status:'active'};
const snapshot = data => ({exists:!!data,data:()=>data});
const fakeDb = {
  collection(name) {
    return {
      doc(id) {
        return {
          collection(subName) { return fakeDb.collection(subName); },
          get: async () => snapshot(name==='lotteries' ? (id==='sandbox'?lottery:null) :
            name==='users' ? (id==='general'?{role:'generalAdmin'}:{role:'lotteryAdmin'}) : null),
          update: async changes => { if (name==='lotteries') Object.assign(lottery,changes); },
          get path() {return name+'/'+id;}
        };
      },
      where() {
        return {
          where() {return this;},
          count() { return {get: async () => ({data:()=>({count:0})})}; },
          limit() {return {get:async()=>({empty:true,size:0,docs:[]})};}
        };
      }
    };
  },
  batch() {
    const steps = [];
    return {
      delete(ref){steps.push(()=>{ if(ref.path==='lotteries/sandbox') lottery=null; });},
      create(ref,record){steps.push(()=>{});},
      update(ref,changes){steps.push(()=>ref.update(changes));},
      async commit(){ for(const op of steps)await op(); }
    };
  },
  async runTransaction(cb) {
    return cb({
      get: ref=>ref.get(),
      update: (ref,changes)=>ref.update(changes)
    });
  }
};
const sandbox = {
  module:{exports:{}}, Buffer,console,process:{env:{}},
  require(spec) {
    if (spec==='crypto') return require('node:crypto');
    if (spec==='../../lib/payment-claims') return require('../lib/payment-claims');
    if (spec==='../telegram/_lib') return {adminDb:()=>fakeDb,FieldValue:{
      serverTimestamp:()=>new Date(),arrayRemove:value=>({remove:value})
    }};
    if (spec==='firebase-admin/auth') return {getAuth:()=>({verifyIdToken:async token=>({uid:token,auth_time:Math.floor(Date.now()/1000)})})};
    if (spec==='firebase-admin/storage') return {getStorage:()=>({bucket:()=>({getFiles:async()=>[[]]})})};
    if(spec==='../../lib/admin-payment-review')return require('../lib/admin-payment-review');
    if(spec==='../../lib/admin-auth')return require('../lib/admin-auth');
    throw new Error('Unexpected require: '+spec);
  }
};
vm.runInNewContext(api,sandbox,{filename:'approvals.js'});
const handle = sandbox.module.exports;
async function send(uid,body) {
  let code=200,output;
  const res={
    setHeader() {},
    status(status) {code=status;return this;},
    json(value) {output=value;return this;}
  };
  await handle({method:'POST',headers:{authorization:'Bearer '+uid},body},res);
  return {code,output};
}
(async ()=>{
  let r=await send('other',{action:'lottery-cleanup-preview',lotteryId:'sandbox'});
  assert.equal(r.code,403,'Lottery Admin cannot delete lotteries');
  r=await send('general',{action:'lottery-cleanup-preview',lotteryId:'sandbox'});
  assert.equal(r.code,200,'General Admin can preview');
  assert.equal(r.output.requests,0);
  assert.equal(r.output.autoPayments,0);
  r=await send('general',{action:'lottery-cleanup-start',lotteryId:'sandbox',confirm:'WRONG',acceptIrreversible:true});
  assert.equal(r.code,400,'Incorrect typed confirmation blocks deletion');
  assert.equal(lottery.status,'active','Bad confirmation cannot close lottery');
  r=await send('general',{action:'lottery-cleanup-start',lotteryId:'sandbox',confirm:'DELETE sandbox',acceptIrreversible:true});
  assert.equal(r.code,200,'Typed confirmation starts cleanup');
  assert.equal(lottery.status,'closed','Lottery closes before data removal');
  assert.equal(lottery.cleanupPhase,'requests');
  r=await send('general',{action:'lottery-cleanup-step',lotteryId:'sandbox'});
  assert.equal(r.code,200,'Empty phase advances successfully');
  assert.equal(lottery.cleanupPhase,'tickets','Cleanup progress remains resumable');
  const phases=[];
  for (let i=0; i<16 && lottery; i++) {
    const step=await send('general',{action:'lottery-cleanup-step',lotteryId:'sandbox'});
    assert.equal(step.code,200,'Next cleanup phase succeeds without a new confirmation');
    phases.push(step.output.phase);
  }
  assert.equal(lottery,null,'Lottery document is gone after all data phases');
  assert.ok(phases.includes('auditLogs'),'Historical lottery audit records are considered');
  assert.ok(phases.includes('autoPayments'),'Automatic payment queue is considered');
  assert.ok(phases.includes('finalProofs'),'Final receipts are considered');
  assert.ok(phases.includes('incomingProofs'),'Temporary receipts are considered');
  assert.equal(phases.at(-1),'done','Completion is confirmed by backend');
  console.log('Mocked General Admin cleanup API tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
