'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MIN_DEPOSIT_SANTIM,santimFromEtb,verifiedEvidence,purchaseId}=require('../lib/wallet-core');
test('wallet monetary values use integer santim',()=>{
 assert.equal(MIN_DEPOSIT_SANTIM,10000);
 assert.equal(santimFromEtb('100'),10000);
 assert.equal(santimFromEtb('100.01'),10001);
 assert.equal(santimFromEtb('0.01'),1);
 for(const input of ['0','-5','1.234','1e3','NaN','12.','100,000'])
  assert.throws(()=>santimFromEtb(input),/Invalid/);
});
test('deposit approval requires exact payment evidence and a trusted worker or GM attestation',context=>{
 context.mock.method(Date,'now',()=>Date.parse('2026-12-10T12:00:00Z'));
 process.env.WALLET_AUTO_DEPOSITS_ENABLED='true';
 process.env.WALLET_CBE_AUTO_DEPOSIT_START_AT='2026-12-01T00:00:00Z';
 context.after(()=>{delete process.env.WALLET_AUTO_DEPOSITS_ENABLED;delete process.env.WALLET_CBE_AUTO_DEPOSIT_START_AT;});
 const receiver={receivingAccount:'1000000000000',receivingOwner:'Tigray Lottery'};
 const e={bank:'cbe',completed:true,receiverVerified:true,...receiver,
  referenceVerified:true,verifiedAmountSantim:10000,currency:'ETB',verificationMethod:'official',
  customerUid:'customer1',verificationPolicy:'receipt_based_v1',receiverAccountStatus:'exact_match',
  providerVerificationMethod:'official',transactionDate:'2026-12-02T12:00:00Z',payerName:'Third-party payer'};
 const deposit={uid:'customer1',legalName:'Customer One',createdAtMs:Date.now(),...receiver};
 const worker={actorId:'system_auto_deposit',actorRole:'trustedAutoWorker'};
 const admin={actorId:'generalAdmin',actorRole:'generalAdmin'};
 assert.doesNotThrow(()=>verifiedEvidence(e,10000,deposit,worker));
 assert.throws(()=>verifiedEvidence({...e,transactionDate:'2026-11-30T23:59:59Z'},10000,deposit,worker),/accepted window/);
 assert.throws(()=>verifiedEvidence({...e,verifiedAmountSantim:9999},10000,deposit,worker),/exact amount/);
 assert.throws(()=>verifiedEvidence({...e,receivingAccount:'123456789'},10000,deposit,worker),/receiving account/);
 assert.throws(()=>verifiedEvidence(e,10000,deposit,admin),/strict provider/);
 const manual={...e,verificationMethod:'gm_manual_review',transactionDate:undefined,reviewedBy:admin.actorId,
  reviewAttestation:'gm_independent_review'};
 assert.doesNotThrow(()=>verifiedEvidence(manual,10000,deposit,admin));
 assert.throws(()=>verifiedEvidence({...manual,reviewAttestation:''},10000,deposit,admin),/independent General Admin/);
 assert.throws(()=>verifiedEvidence({...manual,customerUid:'someone-else'},10000,deposit,admin),/customer does not match/);
});
test('repeat request key derives one stable id and is customer isolated',()=>{
 assert.equal(purchaseId('user01','purchase01'),purchaseId('user01','purchase01'));
 assert.notEqual(purchaseId('user01','purchase01'),purchaseId('user02','purchase01'));
 assert.throws(()=>purchaseId('user01','bad key'),/Invalid/);
});

test('customer web signup accepts 09 and Safaricom 07 Ethiopian numbers',()=>{
 // Exercise the exact normalizer shipped in the browser without external Firebase calls.
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../js/account.js'),'utf8');
 const definition=source.match(/^function normalizePhone\(value\)\{[^\n]+\}$/m);
 assert.ok(definition,'browser phone normalizer must be present');
 const normalizePhone=vm.runInNewContext('('+definition[0]+')');
 assert.equal(normalizePhone('0912345678'),'+251912345678');
 assert.equal(normalizePhone('+251912345678'),'+251912345678');
 assert.equal(normalizePhone('0791234567'),'+251791234567');
 assert.equal(normalizePhone('+251791234567'),'+251791234567');
 assert.equal(normalizePhone('251791234567'),'+251791234567');
 for(const value of ['0691234567','0891234567','079123456','07912345678','+254791234567',''])
  assert.throws(()=>normalizePhone(value),/Enter a valid Ethiopian mobile number/);
});
