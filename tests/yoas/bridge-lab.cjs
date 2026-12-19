'use strict';
const {createServer}=require('node:http');
const {createHash,randomBytes}=require('node:crypto');
const {assertLab,createBridge}=require('../../lib/yoas/bridge.cjs');
const {target}=require('../../lib/yoas/receipt.cjs');
const {verifyCheckEtPayment}=require('../../lib/checket-verify');
const {runQueueItem}=require('../../lib/cbe-auto-worker');
const {BUCKET}=require('../../api/customer/_receipt-upload');
const assert=require('node:assert/strict');
const account='1000000000123',holder='FICTIONAL TRAINING CENTER';
const digest=b=>createHash('md5').update(b).digest('base64');

// This in-memory bucket implements just the Firebase file interface used by checkout.
// The app's existing signing, upload validation, finalization and OCR run unchanged.
function bucketFixture(){
  const objects=new Map(),policies=new Map();
  let origin,onRead;
  function file(key){
    const read=()=>{
      const value=objects.get(key);
      if(!value)throw Object.assign(Error('Missing fixture'),{code:404});
      return value;
    };
    return {name:key,
      async save(bytes,options){
        assert.equal(options.preconditionOpts.ifGenerationMatch,0);
        assert.equal(options.validation,'crc32c');
        assert.equal(options.resumable,false);
        assert.equal(options.metadata.cacheControl,'private, no-store');
        assert.equal(objects.has(key),false);
        const {contentType,metadata}=options.metadata;
        assert.equal(Object.keys(metadata).join(','),'proofsession');
        assert.ok(key.startsWith('payment-proof-incoming/'+target+'/'+metadata.proofsession+'.'));
        objects.set(key,{bytes:Buffer.from(bytes),session:metadata.proofsession,mime:contentType});
      },
      async generateSignedPostPolicyV4(config){
        const signature=randomBytes(24).toString('hex');
        const fields={key,...config.fields,signature};
        policies.set(signature,{fields,config});
        return [{url:origin+'/private-upload',fields}];
      },
      async getMetadata(){
        const {bytes,session,mime}=read();
        return [{size:bytes.length,contentType:mime,metadata:{proofsession:session},generation:'1',md5Hash:digest(bytes)}];
      },
      async download(range){
        const {bytes}=read();
        if(!range&&onRead&&key.startsWith('payment-proofs/')){
          const callback=onRead;onRead=null;await callback();
        }
        return [range?bytes.subarray(range.start,range.end+1):bytes];
      },
      async copy(destination,options){
        assert.equal(options.preconditionOpts.ifGenerationMatch,0);
        if(objects.has(destination.name))throw Object.assign(Error('Already present'),{code:412});
        objects.set(destination.name,read());
      },
      async delete(){objects.delete(key);}
    };
  }
  return {
    onFinalRead(callback){onRead=callback;},
    setOrigin(value){origin=value;},
    storage:{bucket(name){assert.equal(name,BUCKET);return {file};}},
    async upload(req){
      const form=await new Request(origin+'/private-upload',{method:'POST',headers:req.headers,body:req,duplex:'half'}).formData();
      const policy=policies.get(form.get('signature'));
      if(!policy||policy.config.expires<Date.now())return 403;
      for(const [k,v] of Object.entries(policy.fields))if(form.get(k)!==v)return 403;
      const upload=form.get('file');
      const size=policy.config.conditions.find(c=>c[0]==='content-length-range');
      if(!upload||upload.size<1||upload.size>size[2]||upload.type!==form.get('Content-Type'))return 400;
      objects.set(form.get('key'),{bytes:Buffer.from(await upload.arrayBuffer()),
        session:form.get('x-goog-meta-proofsession'),mime:upload.type});
      policies.delete(form.get('signature'));
      return 204;
    },
    paths:()=>[...objects.keys()],
    bytes:path=>objects.get(path)?.bytes
  };
}

async function openLab(db,localFetch){
  assertLab(db,'http://127.0.0.1:8081');
  if(process.env.FIREBASE_SERVICE_ACCOUNT_JSON||process.env.GOOGLE_APPLICATION_CREDENTIALS)
    throw Error('Credentials are forbidden in the isolated harness');
  Object.assign(process.env,{
    VERCEL_ENV:'production',PAYMENT_PROOF_TOKEN_SECRET:randomBytes(32).toString('hex'),
    LOTTERY_CBE_AUTO_APPROVAL_ENABLED:'true',LOTTERY_CBE_RECEIPT_OCR_ENABLED:'true',
    LOTTERY_CBE_AUTO_APPROVAL_START_AT:new Date(Date.now()-600000).toISOString(),
    LOTTERY_CBE_AUTO_APPROVAL_CRON_SECRET:randomBytes(32).toString('hex'),
    LOTTERY_PUBLIC_RATE_LIMIT_MODE:'enforce',LOTTERY_PUBLIC_RATE_LIMIT_PEPPER:randomBytes(32).toString('hex'),
    CHECK_ET_API_KEY:'offline-fixture-only'
  });
  const bucket=bucketFixture();
  const storage=require.resolve('firebase-admin/storage');
  const previous=require.cache[storage];
  require.cache[storage]={id:storage,filename:storage,loaded:true,exports:{getStorage:()=>bucket.storage}};
  const endpoint=require('../../api/customer/create-request');
  const approvals=require('../../api/admin/approvals');
  const lot={name:'test 222',price:10,status:'active',approvalMode:'automatic',paymentEvidenceMode:'standard',
    paymentAccounts:[{bank:'CBE',number:account,holderName:holder}],min:1,max:500,nextTicketNumber:1};
  const activation={account,holderKey:holder,enabled:true,version:1,activatedAt:new Date()};
  const settings=db.collection('lotteries').doc(target);
  await settings.set(lot);
  await db.collection('autoApprovalActivations').doc(target).set(activation);
  const counts={checkout:0,policies:0,provider:0};
  const server=createServer(async(req,res)=>{
    res.status=code=>{res.statusCode=code;return res;};
    res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
    try{
      if(req.method!=='POST')return res.status(405).end();
      if(req.url==='/private-upload')return res.status(await bucket.upload(req)).end();
      if(req.url!=='/api/customer/create-request')return res.status(404).end();
      let body='';
      req.setEncoding('utf8');
      for await(const chunk of req){body+=chunk;if(body.length>16000)return res.status(413).end();}
      req.body=JSON.parse(body);
      const pilot=req.body.action==='yoas-submit-test-222';
      if(!pilot&&(req.body.lotteryId!==target||!['authorize-receipt-upload',undefined].includes(req.body.action)))
        return res.status(403).end();
      if(!pilot){if(req.body.action)counts.policies++;else counts.checkout++;}
      req.headers['x-forwarded-for']=pilot?'192.0.2.2':'192.0.2.1';
      await endpoint(req,res);
    }catch{res.status(500).json({ok:false});}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  bucket.setOrigin(origin);
  const transport=(url,options)=>{
    assert.equal(new URL(url).origin,origin);
    assert.equal(options.redirect,'error');
    return localFetch(url,options);
  };
  // Only the provider response is simulated. The real multipart Check.et adapter,
  // evidence cache, automatic eligibility checks and approval transaction run here.
  async function verifyOrder(requestId,reference,amount,scenario='paid'){
    assertLab(db,origin);
    const order=(await db.collection('ticketRequests').doc(requestId).get()).data();
    assert.equal(order.lotteryId,target);
    const verify=input=>verifyCheckEtPayment(input,{apiUrl:origin+'/checket-fixture',fetchImpl:async(url,{body})=>{
      counts.provider++;
      assert.equal(url,origin+'/checket-fixture');
      assert.equal(body.get('bank'),'cbe');
      assert.equal(body.get('account_number'),account);
      assert.equal(body.get('require_receiver_match'),'1');
      assert.equal(body.get('expected_amount'),String(order.total));
      assert.deepEqual(Buffer.from(await body.get('receipt_file').arrayBuffer()),bucket.bytes(order.proofPath));
      if(scenario==='offline')throw Error('Simulated provider outage');
      return Response.json({success:true,exists:true,code:'verified',duplicate:scenario==='duplicate',
        checks:{status:'pass',amount:'match',receiver:'match'},
        data:{bank:'cbe',verification_method:'official',transaction_number:reference,
          receipt:{amount,status:'completed',currency:'ETB',receiver_account:account,
            receiver_name:holder,transaction_date:new Date(Date.now()-10000).toISOString()}}});
    }});
    return runQueueItem(db,requestId,{verify,
      approve:(id,lotteryId,ref,guard)=>approvals._approveRequestForEmulator(db,{uid:'system:checket-cbe'},
        {role:'generalAdmin'},id,lotteryId,ref,guard),
      reject:(id,lotteryId,ref,reason)=>approvals._rejectRequestAutoCbeForEmulator(db,id,lotteryId,ref,reason)});
  }
  return {origin,lot,settings,counts,bucket,verifyOrder,transport,
    bridge:createBridge({db,origin,transport}),
    close(){server.closeAllConnections();server.close();if(previous)require.cache[storage]=previous;else delete require.cache[storage];}};
}
module.exports={openLab};
