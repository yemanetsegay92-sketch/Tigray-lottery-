'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluateAutoPayment,nameKey}=require('../lib/cbe-auto-eligibility');
const {checkWorkerSecret,inspectRequest,processOne,runQueueItem}=require('../lib/cbe-auto-worker');
const {enabledFor,configuredCbe}=require('../lib/cbe-auto-activation');
const {cutoverMs,isAfterCutover}=require('../lib/cbe-auto-cutover');
const {approvalModeFor,usesAutomaticApproval}=require('../lib/lottery-approval-mode');
const {verifyCheckEtPayment}=require('../lib/checket-verify');
const created=new Date(Date.now()-10*60000).toISOString();
const purchase={status:'pending',lotteryId:'safe-lottery',reference:'FTTEST12345',
  total:1000,quantity:1,createdAt:created};
const lottery={status:'active',approvalMode:'automatic',paymentAccounts:[{
  bank:'CBE',number:'1000123456789',holderName:'MAHLIET TSEGAY GIDEY'
}]};
const verification={bank:'cbe',reportedBank:'cbe',verified:true,status:'completed',verificationMethod:'official',
  providerDuplicate:false,providerCbeAccountCheck:true,
  providerCheckStatus:'pass',providerReceiverCheck:'match',providerAmountCheck:'match',
  strictReceiverMatchRequested:true,warnings:[],
  receiverAccountStatus:'masked_unverifiable',maskedReceiverSuffix:'6789',
  receiverName:'Mrs Mahliet Tsegay Gidey',currency:'ETB',amount:1000,
  reportedTransactionNumber:'FTTEST12345',
  transactionDate:new Date(Date.now()-9*60000).toISOString()};
const unused={claimStatus:'unused',otherCount:0,otherApprovedCount:0,truncated:false};
const activation={version:1,enabled:true,account:'1000123456789',holderKey:'MAHLIET TSEGAY GIDEY'};
const env={VERCEL_ENV:'production',LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',
  LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-40*60000).toISOString(),
  LOTTERY_CBE_AUTO_APPROVAL_LOTTERY_IDS:'safe-lottery',
  LOTTERY_CBE_AUTO_APPROVAL_ACCOUNT_BINDINGS:JSON.stringify({'safe-lottery':'1000123456789'}),
  CHECK_ET_API_KEY:'not-real-provider-key',
  LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'A'.repeat(45)};
function assess(v={},p=purchase,l=lottery,d=unused){
  return evaluateAutoPayment({purchase:p,lottery:l,verification:{...verification,...v},duplicate:d});
}
function fakeDb({p=purchase,l=lottery,activationState=activation,claim=false,other=[],queueState='processing',attempts=1}={}){
  const logs=[];
  const queue=new Map();
  const requests=new Map();
  const copyRequest=Object.assign({},p);
  const getQueue=id=>{
    if(!queue.has(id))queue.set(id,{attempts,state:queueState});
    return queue.get(id);
  };
  return {
    logs,queue,requests,
    runTransaction:async fn=>fn({
      get:async ref=>ref.get(),
      update:(ref,changes)=>ref.update(changes),
      create:(ref,changes)=>ref.update(changes)
    }),
    collection(name){
      return {
        doc(id){
          return {
            id,
            async get(){
              if(name==='ticketRequests')return {id,exists:!!p,data:()=>requests.get(id)||copyRequest};
              if(name==='lotteries')return {id,exists:!!l,data:()=>l};
              if(name==='autoApprovalActivations')return {id,exists:!!activationState,data:()=>activationState};
              if(name==='paymentClaims')return {id,exists:!!claim,data:()=>({requestId:'different'})};
              if(name==='autoPaymentQueue')return {id,exists:true,data:()=>getQueue(id)};
              throw Error('unexpected collection '+name);
            },
            update(changes){
              logs.push({name,id,update:changes});
              if(name==='autoPaymentQueue')Object.assign(getQueue(id),changes);
              if(name==='ticketRequests')Object.assign(copyRequest,changes);
              return Promise.resolve();
            }
          };
        },
        where(field,op,value){
          assert.equal(name,'ticketRequests');
          assert.equal(field,'reference');assert.equal(op,'==');
          return {limit(n){assert.equal(n,21);return {get:async()=>({
            docs:other.map((o,i)=>({id:o.id||'other-'+i,data:()=>o})),
            size:other.length
          })}}};
        }
      };
    }
  };
}
test('reference and screenshot payment become eligible after official receipt verification',()=>{
  assert.equal(assess().eligible,true);
  assert.equal(assess({}, {...purchase,reference:''}).eligible,true);
  assert.equal(nameKey('Mrs Mahliet Tsegay Gidey'),'MAHLIET TSEGAY GIDEY');
});
test('no CBE account, wrong holder, or contradictory visible suffix prevents approval',()=>{
  assert.equal(assess({receiverName:'Other Person'}).eligible,false);
  assert.equal(assess({maskedReceiverSuffix:'0000'}).eligible,false);
  assert.equal(assess({maskedReceiverSuffix:''}).eligible,true);
  assert.equal(assess({},purchase,{...lottery,paymentAccounts:[]}).eligible,false);
  assert.equal(assess({},purchase,{...lottery,paymentAccounts:[
    ...lottery.paymentAccounts,{bank:'CBE',number:'1000999912345',holderName:'Other'}
  ]}).eligible,false);
});
test('forged, unconfirmed, duplicated, unverified receiver checks never qualify',()=>{
  for(const change of [
    {verified:false},{status:'pending'},{verificationMethod:'ocr'},
    {providerDuplicate:true},{providerCbeAccountCheck:false},
    {receiverAccountStatus:'masked_suffix_mismatch'},
    {amount:900},{currency:'USD'},{reportedTransactionNumber:'FTWRONGREF88'}
  ])assert.equal(assess(change).eligible,false,JSON.stringify(change));
});
test('delayed receipt submissions qualify; missing or future bank time never qualifies',()=>{
  assert.equal(assess({transactionDate:new Date(Date.now()-5*3600000).toISOString()}).eligible,true);
  assert.equal(assess({}, {...purchase,createdAt:new Date(Date.now()-5*3600000).toISOString()}).eligible,true);
  for(const date of [null,new Date(Date.now()+60*60000).toISOString()])
    assert.equal(assess({transactionDate:date}).eligible,false);
});
test('worker accepts an unused five-hour-old payment after the launch cutover',async()=>{
  const delayed={...verification,transactionDate:new Date(Date.now()-5*3600000).toISOString()};
  const db=fakeDb();let calls=0;
  const result=await inspectRequest(db,'req-delayed',{env:{...env,
    LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-24*3600000).toISOString()},
    verify:async()=>{calls++;return delayed;}});
  assert.equal(result.decision,'eligible');
  assert.equal(calls,1);
});
test('amount only 0.01 birr off is rejected',()=>{
  assert.equal(assess({amount:1000.01}).eligible,false);
});
test('claim consumed or another pending purchase with reference blocks auto approval',()=>{
  assert.equal(assess({},purchase,lottery,{...unused,claimStatus:'used_by_another_request'}).eligible,false);
  assert.equal(assess({},purchase,lottery,{...unused,otherCount:1}).eligible,false);
});
test('CBE automation requires server-owned activation and global worker gates',()=>{
  assert.equal(enabledFor(lottery,activation,env),true);
  assert.equal(configuredCbe(lottery).account,activation.account);
  assert.equal(enabledFor(lottery,null,env),false);
  assert.equal(enabledFor(lottery,{...activation,enabled:false},env),false);
  assert.equal(enabledFor(lottery,{...activation,account:'1000999999999'},env),false);
  assert.equal(enabledFor(lottery,{...activation,holderKey:'OTHER HOLDER'},env),false);
  for(const overrides of [
    {VERCEL_ENV:'preview'},{LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'false'},
    {LOTTERY_CBE_AUTO_APPROVAL_START_AT:''},{CHECK_ET_API_KEY:''},
    {LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:'short'}
  ])assert.equal(enabledFor(lottery,activation,{...env,...overrides}),false);
});
test('no activation, pause, or changed CBE account never contacts Check.et',async()=>{
  for(const activationState of [null,{...activation,enabled:false},
    {...activation,account:'1000999999999'}]) {
    const db=fakeDb({activationState});
    const result=await inspectRequest(db,'req-disabled',{env,
      verify:()=>{throw Error('must not verify without matching activation')}});
    assert.equal(result.decision,'disabled');
  }
});
test('legacy or explicitly manual lotteries always resolve to manual approval',async()=>{
  assert.equal(approvalModeFor({}), 'manual');
  assert.equal(usesAutomaticApproval({approvalMode:'manual'}), false);
  assert.equal(usesAutomaticApproval({approvalMode:'automatic'}), true);
  for(const manualLottery of [{...lottery,approvalMode:'manual'},
    Object.fromEntries(Object.entries(lottery).filter(([key])=>key!=='approvalMode'))]){
    const db=fakeDb({l:manualLottery});
    const result=await inspectRequest(db,'req-manual',{env,
      verify:()=>{throw Error('manual lottery must never contact Check.et')}});
    assert.equal(result.decision,'manual_review');
    assert.deepEqual(result.reasons,['lottery_uses_manual_approval']);
  }
});
test('changed receiving account must invalidate existing activation',async()=>{
  const changed={...lottery,paymentAccounts:[{...lottery.paymentAccounts[0],number:'1000999999999'}]};
  const db=fakeDb({l:changed});
  const result=await inspectRequest(db,'req-bound',{env,
    verify:()=>{throw Error('must not contact Check.et for an unbound receiving account')}});
  assert.equal(result.decision,'disabled');
  assert.deepEqual(result.reasons,['automatic_activation_missing_paused_or_global_off']);
});
test('cron requires constant-time matching secret and cannot run with missing secret',()=>{
  assert.equal(checkWorkerSecret({headers:{authorization:'Bearer '+env.LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET}},env),true);
  assert.equal(checkWorkerSecret({headers:{authorization:'Bearer '+env.LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET.slice(0,-1)+'B'}},env),false);
  assert.equal(checkWorkerSecret({headers:{authorization:'Bearer 😀'.repeat(45)}},env),false);
  assert.equal(checkWorkerSecret({headers:{}},{...env,LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:''}),false);
});
test('inspector safely verifies a reference and checks global claim',async()=>{
  const db=fakeDb();let calls=0;
  const result=await inspectRequest(db,'req-1',{env,verify:async input=>{
    calls++;assert.equal(input.bank,'cbe');assert.equal(input.accountNumber,'1000123456789');
    assert.equal(input.transactionNumber,'FTTEST12345');
    return verification;
  }});
  assert.equal(calls,1);
  assert.equal(result.decision,'eligible');
  assert.equal(result.immutableGuard.reference,'FTTEST12345');
});
const receiptPurchase={...purchase,reference:'',proofPath:'payment-proofs/safe-lottery/final.pdf',
  proofMime:'application/pdf',receiptExtraction:{ok:true,reference:'FTTEST12345'}};
const receiptFile={buffer:Buffer.from('%PDF-synthetic original receipt'),mime:'application/pdf'};
test('an uploaded receipt is the first provider input, with the local reference kept for comparison',async()=>{
 const image={buffer:Buffer.from('synthetic original CBE screenshot'),mime:'image/png'};
 const {extractReferenceFromReceipt}=require('../lib/cbe-receipt-reference');
 const extraction=await extractReferenceFromReceipt({...image,bank:'cbe',
  recognizeImage:async()=>'CBE transfer reference FTTEST1234O'});
 assert.equal(extraction.originalReference,'FTTEST1234O');
 assert.equal(extraction.reference,'FTTEST12340');
 for(const reference of ['',extraction.reference]){
  const db=fakeDb({p:{...receiptPurchase,reference,receiptExtraction:extraction}});
  let calls=0;
  const result=await inspectRequest(db,'req-2',{env,readReceipt:async()=>image,verify:async input=>{
   calls++;
   assert.deepEqual(input,{bank:'cbe',accountNumber:'1000123456789',expectedAmount:1000,receiptFile:image});
   assert.equal(db.queue.get('req-2').firstCheckEtInputMethod,'receipt');
   assert.equal(db.queue.get('req-2').firstSubmittedReference,'FTTEST12340');
   return {...verification,reportedTransactionNumber:'FTTEST12340'};
  }});
  assert.equal(calls,1);
  assert.equal(result.decision,'eligible');
 }
});
test('missing original receipt never falls back to sending the OCR number',async()=>{
 const db=fakeDb({p:receiptPurchase});
 let calls=0;
 const result=await inspectRequest(db,'missing-receipt',{env,readReceipt:async()=>{throw Error('Missing storage object');},
  verify:async()=>{calls++;return verification;}});
 assert.deepEqual(result.reasons,['original_receipt_unavailable']);
 assert.equal(calls,0);
 assert.equal(db.queue.get('missing-receipt').verificationAttemptStartedAt,undefined);
});
test('verified mobile_api receipt with strict receiver match can approve a short mask',async()=>{
 const db=fakeDb({p:receiptPurchase});
 let approvals=0;
 const state=await processOne(db,'mobile-receipt',{env,readReceipt:async()=>receiptFile,
  verify:async()=>({...verification,verificationMethod:'mobile_api',maskedReceiverSuffix:'89',
   providerHttpStatus:200,providerCode:'verified'}),
  approve:async()=>{approvals++;}});
 assert.equal(state,'approved');
 assert.equal(approvals,1);
 assert.equal(db.queue.get('mobile-receipt').firstCheckEtResult.providerHttpStatus,200);
});

test('unknown receiver, insufficient amount, and missing provider checks remain manual',async()=>{
 let index=0;
 for(const change of [
  {providerReceiverCheck:'unknown',providerCbeAccountCheck:false},
  {providerAmountCheck:'lower',amount:900,verified:false,providerCode:'amount_mismatch'},
  {providerCheckStatus:'unknown',providerReceiverCheck:'unknown',providerCbeAccountCheck:false}
 ]){
  const db=fakeDb({p:receiptPurchase});let approvals=0;
  const state=await processOne(db,'strict-failure-'+index++,{env,readReceipt:async()=>receiptFile,
   verify:async()=>({...verification,...change}),approve:async()=>{approvals++;}});
  assert.equal(state,'manual_review');assert.equal(approvals,0);
 }
});
test('failed receipt extraction never calls provider',async()=>{
 const db=fakeDb({p:{...purchase,reference:'',proofPath:'payment-proofs/safe-lottery/final.pdf',receiptExtraction:{ok:false,reason:'reference_not_found'}}});
 const result=await inspectRequest(db,'req-ocr-fail',{env,verify:()=>{throw Error('must never call')}});
 assert.deepEqual(result.reasons,['receipt_extraction_failed']);
});
test('a saved successful bank result is reused with zero repeat Check.et calls',async()=>{
  const db=fakeDb();let calls=0;
  let result=await inspectRequest(db,'req-cached',{env,verify:async()=>{calls++;return verification;}});
  assert.equal(result.decision,'eligible');
  assert.equal(calls,1);
  const evidence=db.queue.get('req-cached').verifiedEvidence;
  assert.equal(evidence.payment.reportedTransactionNumber,'FTTEST12345');
  assert.equal(evidence.payment.providerCbeAccountCheck,true);
  assert.equal(evidence.payment.verified,true);
  result=await inspectRequest(db,'req-cached',{env,verify:async()=>{
    throw Error('Check.et must NEVER be called twice');
  }});
  assert.equal(result.decision,'eligible');
  assert.equal(calls,1);
  assert.equal(result.immutableGuard.verifiedAt,evidence.verifiedAt.getTime());
});
test('a provider error after the durable attempt marker cannot cause a duplicate verification',async()=>{
  const db=fakeDb();let calls=0;
  const first=await inspectRequest(db,'req-failed',{env,verify:async()=>{
    calls++;throw Object.assign(new Error('Check.et might already have verified'),{statusCode:503});
  }});
  assert.equal(first.decision,'manual_review');
  const second=await inspectRequest(db,'req-failed',{env,verify:async()=>{
    calls++;throw Error('repeat must not happen');
  }});
  assert.equal(second.decision,'manual_review');
  assert.equal(calls,1);
  assert.ok(second.reasons.includes('verification_cache_attempted_without_saved_response'));
});
test('a changed purchase invalidates saved receipt evidence and never calls Check.et again',async()=>{
  const db=fakeDb();
  const first=await inspectRequest(db,'req-changed',{env,verify:async()=>verification});
  assert.equal(first.decision,'eligible');
  db.requests.set('req-changed',{...purchase,total:1001});
  const second=await inspectRequest(db,'req-changed',{env,verify:async()=>{
    throw Error('must not repeat');
  }});
  assert.equal(second.decision,'manual_review');
  assert.ok(second.reasons.includes('verification_cache_changed'));
});
test('an already-approved request is reconciled without another provider call',async()=>{
  const db=fakeDb({p:{...purchase,status:'approved'}});
  const state=await processOne(db,'req-approved',{env,verify:()=>{
    throw Error('already approved: must not reverify');
  },approve:()=>{throw Error('must not assign a second ticket')}});
  assert.equal(state,'approved');
  assert.equal(db.queue.get('req-approved').state,'approved');
});
test('no production env gate means verification is never attempted',async()=>{
  const db=fakeDb();
  const result=await inspectRequest(db,'req-3',{env:{...env,VERCEL_ENV:'preview'},
    verify:()=>{throw Error('must not contact Check.et')}});
  assert.equal(result.decision,'disabled');
});
test('valid candidate calls the actual atomic approval hook; queue records success',async()=>{
  const db=fakeDb();let approved=0;
  const state=await processOne(db,'req-1',{env,verify:async()=>verification,
    approve:async(id,lot,ref,guard)=>{
      approved++;assert.equal(id,'req-1');assert.equal(lot,'safe-lottery');
      assert.equal(ref,'FTTEST12345');assert.equal(guard.policy,'CBE_UNATTENDED_V2');
    }});
  assert.equal(state,'approved');assert.equal(approved,1);
  assert.equal(db.logs.at(-1).update.state,'approved');
});
test('amount mismatch results in manual review, no issuance callback invoked',async()=>{
  const db=fakeDb();
  const state=await processOne(db,'req-1',{env,verify:async()=>({...verification,amount:200}),
    approve:()=>{throw Error('must not approve');}});
  assert.equal(state,'manual_review');
  assert.equal(db.logs.at(-1).update.state,'manual_review');
});
test('uncertain Check.et responses go to manual review, never blindly reverify',async()=>{
  const db=fakeDb();
  let approvals=0;
  const state=await processOne(db,'req-1',{env,verify:input=>verifyCheckEtPayment(input,{
    apiKey:'mock-key',fetchImpl:async()=>({status:503,json:async()=>({message:'Private provider detail'})})
  }),approve:()=>{approvals++;}});
  assert.equal(state,'manual_review');
  assert.equal(approvals,0);
  assert.equal(db.queue.get('req-1').firstCheckEtState,'uncertain');
  assert.deepEqual(db.queue.get('req-1').firstCheckEtResult,{
    providerHttpStatus:503,providerCode:'unknown',providerValidationFields:[],
    providerErrorReasons:[],failureReason:'provider_http_error'
  });
  assert.equal(db.logs.at(-1).update.state,'manual_review');
});

test('automatic review distinguishes a local timeout from an upstream HTTP 503',async()=>{
  const db=fakeDb();
  await inspectRequest(db,'req-timeout',{env,verify:input=>verifyCheckEtPayment(input,{
    apiKey:'mock-key',fetchImpl:async()=>{throw Object.assign(new Error('Private detail'),{name:'AbortError'});}
  })});
  assert.deepEqual(db.queue.get('req-timeout').firstCheckEtResult,{failureReason:'request_timeout'});
});

test('historical test-only receipts are rejected by explicit cutover in both purchase and bank dates',()=>{
  assert.ok(Number.isFinite(cutoverMs(env)));
  assert.equal(isAfterCutover(purchase.createdAt,verification.transactionDate,env),true);
  const late={...env,LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-5*60000).toISOString()};
  assert.equal(isAfterCutover(purchase.createdAt,verification.transactionDate,late),false);
  assert.equal(isAfterCutover(new Date().toISOString(),
    new Date(Date.now()-15*60000).toISOString(),late),false);
});
test('cutover has timezone and defaults fail-closed',()=>{
  assert.equal(Number.isNaN(cutoverMs({...env,LOTTERY_CBE_AUTO_APPROVAL_START_AT:'2026-10-30T12:00'})),true);
  assert.equal(Number.isNaN(cutoverMs({...env,LOTTERY_CBE_AUTO_APPROVAL_START_AT:'not-a-date'})),true);
  assert.equal(enabledFor('safe-lottery',{...env,LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()+120000).toISOString()}),false);
});
test('a pre-cutover pending test purchase never triggers a provider call',async()=>{
  const old={...purchase,createdAt:new Date(Date.now()-55*60000).toISOString()};
  const db=fakeDb({p:old});
  const result=await inspectRequest(db,'req-legacy',{env,
    verify:()=>{throw Error('historical request should not use Check.et quota')}});
  assert.equal(result.decision,'manual_review');
  assert.deepEqual(result.reasons,['purchase_before_go_live_cutover']);
});
test('new purchase paid before cutover cannot approve, even with otherwise matching receipt',async()=>{
  const db=fakeDb();
  const oldBank={...verification,transactionDate:new Date(Date.now()-55*60000).toISOString()};
  const result=await inspectRequest(db,'req-legacy-payment',{env,verify:async()=>oldBank});
  assert.equal(result.decision,'manual_review');
  assert.deepEqual(result.reasons,['purchase_or_bank_transfer_before_go_live_cutover']);
});

test('event dispatch leases one exact request, approves once, and ignores repeat delivery',async()=>{
  const id='a'.repeat(40);
  const db=fakeDb({queueState:'pending',attempts:0});
  let approvals=0;
  const options={env,verify:async()=>verification,approve:async()=>{approvals++;}};
  const first=await runQueueItem(db,id,options);
  assert.deepEqual(first,{processed:1,approved:1,rejected:0,manual_review:0,retry:0});
  assert.equal(approvals,1);
  assert.equal(db.queue.get(id).attempts,1);
  const repeated=await runQueueItem(db,id,{...options,verify:async()=>{
    throw new Error('Repeated event must not contact bank provider');
  }});
  assert.equal(repeated.processed,0);
  assert.equal(approvals,1);
});
test('event dispatch fails closed for preview or malformed queue IDs',async()=>{
  const db=fakeDb({queueState:'pending',attempts:0});
  const callback=()=>{throw new Error('must not verify or approve')};
  const invalid=await runQueueItem(db,'wrong-id',{env,verify:callback,approve:callback});
  assert.equal(invalid.processed,0);
  const disabled=await runQueueItem(db,'b'.repeat(40),{
    env:{...env,VERCEL_ENV:'preview'},verify:callback,approve:callback
  });
  assert.equal(disabled.processed,0);
  assert.equal(disabled.disabled,true);
  assert.equal(db.logs.length,0);
});
test('consumed database reference blocks provider before an attempt marker',async()=>{
 let calls=0;const db=fakeDb({claim:true});const r=await inspectRequest(db,'consumed-before-call',{env,verify:async()=>{calls++;return verification;}});
 assert.equal(calls,0);assert.equal(r.decision,'reject');assert.equal(r.rejection.code,'duplicate');assert.ok(!db.queue.get('consumed-before-call').verificationAttemptStartedAt);
});
for(const [name,response] of [
 ['insufficient amount',{...verification,amount:80}],
 ['HTTP 404',{...verification,verified:false,exists:false,providerHttpStatus:404,providerCode:'not_found'}]
])test(name+' remains manual review with one call and no automatic retry',async()=>{
 const db=fakeDb();let calls=0;const options={env,verify:async()=>{calls++;return response}};
 assert.equal((await inspectRequest(db,'manual-'+name,options)).decision,'manual_review');
 assert.equal((await inspectRequest(db,'manual-'+name,options)).decision,'manual_review');assert.equal(calls,1);
});
test('only corroborated documented provider failures are automatically rejected',async()=>{
 const cases=[
  [{providerHttpStatus:409,providerCode:'duplicate',providerDuplicate:true},'duplicate'],
  [{providerHttpStatus:422,providerCode:'receiver_mismatch',providerReceiverCheck:'mismatch'},'receiver_mismatch'],
  [{providerHttpStatus:422,providerCode:'account_mismatch',providerReceiverCheck:'mismatch'},'account_mismatch'],
  [{providerHttpStatus:422,providerCode:'amount_mismatch',providerAmountCheck:'lower',amount:80},'amount_mismatch']
 ];
 for(const [change,code] of cases){
  const db=fakeDb();
  const result=await inspectRequest(db,'reject-'+code,{env,verify:async()=>({...verification,verified:false,exists:true,...change})});
  assert.equal(result.decision,'reject');assert.equal(result.rejection.code,code);
 }
 for(const change of [
  {providerHttpStatus:422,providerCode:'receiver_unknown',providerReceiverCheck:'unknown'},
  {providerHttpStatus:422,providerCode:'amount_mismatch',providerAmountCheck:'unknown',amount:80},
  {providerHttpStatus:422,providerCode:'receiver_mismatch',providerReceiverCheck:'unknown'},
  {providerHttpStatus:422,providerCode:'unreadable_image'}
 ]){
  const db=fakeDb();
  const result=await inspectRequest(db,'manual-unknown-'+Math.random(),{env,verify:async()=>({...verification,verified:false,exists:true,...change})});
  assert.equal(result.decision,'manual_review');
 }
});

// Regression: Check.et identifies a wrong account from the submitted file,
 // but returns a V2 receipt identifier rather than the locally extracted FT.
test('explicit receipt account mismatch rejects without matching FT or bank date',async()=>{
  const response={...verification,providerHttpStatus:422,providerCode:'account_mismatch',
    inputMethod:'pdf',providerSuccess:false,verified:false,exists:false,
    providerDuplicate:false,providerCbeAccountCheck:false,
    reportedTransactionNumber:'V2-HFHCXOM2R36VLYQFRVZY37567346',
    status:'unknown',verificationMethod:'unknown',transactionDate:null,
    providerCheckStatus:'unknown',providerReceiverCheck:'unknown',
    receiverAccountStatus:'not_returned',amount:null};
  const db=fakeDb({p:receiptPurchase});let calls=0,rejections=0;
  const state=await processOne(db,'receipt-account-mismatch',{env,
    readReceipt:async()=>receiptFile,verify:async input=>{
      calls++;assert.equal(input.receiptFile,receiptFile);
      assert.equal(input.accountNumber,'1000123456789');
      return response;
    },approve:async()=>assert.fail('must not approve'),
    reject:async(id,lot,ref,rejection)=>{
      rejections++;assert.equal(ref,'FTTEST12345');
      assert.equal(rejection.code,'account_mismatch');
      assert.equal(rejection.receiptMismatchFingerprint,db.queue.get(id).verificationAttemptFingerprint);
    }});
  assert.equal(state,'rejected');assert.equal(calls,1);assert.equal(rejections,1);
  assert.equal(db.queue.get('receipt-account-mismatch').firstCheckEtResult.reportedTransactionNumber,response.reportedTransactionNumber);
  for(const [name,change,p] of [
    ['not-found',{providerHttpStatus:404,providerCode:'not_found'},receiptPurchase],
    ['other-422',{providerCode:'receiver_unknown'},receiptPurchase],
    ['reference-only',{inputMethod:'reference'},purchase],
    ['contradictory-match',{providerReceiverCheck:'match'},receiptPurchase],
    ['no-strict-match-request',{strictReceiverMatchRequested:false},receiptPurchase]
  ]){
    const manual=await inspectRequest(fakeDb({p}),'mismatch-'+name,{env,
      readReceipt:async()=>receiptFile,verify:async()=>({...response,...change})});
    assert.equal(manual.decision,'manual_review',name);
  }
});
