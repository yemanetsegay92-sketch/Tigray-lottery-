'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');
assert.equal(process.env.GCLOUD_PROJECT,'demo-office-dm4');assert(['127.0.0.1:8080','127.0.0.1:8289'].includes(process.env.FIRESTORE_EMULATOR_HOST));
const {initializeApp,deleteApp}=require('firebase-admin/app'),app=initializeApp({projectId:'demo-office-dm4'});
const db=require('firebase-admin/firestore').getFirestore(app);
const {handle,dispatch}=require('../lib/dan-mart/api.cjs'),{ID,control}=require('../lib/dan-mart/policy.cjs');
const admin=p=>dispatch(db,{uid:'owner'},p);
const issue=async(slot,name='Fictional User')=>(await admin({op:'issue-code',slot,name})).code;
const make=()=>crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const sign=(keys,payload,at=Date.now())=>{
 const publicKey=keys.publicKey.export({format:'der',type:'spki'}).toString('base64'),nonce=crypto.randomUUID();
 const signature=crypto.sign('sha256',Buffer.from(JSON.stringify([ID,'operator-v1',publicKey,nonce,at,payload])),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
 return {lotteryId:ID,operatorStation:true,nonce,at,publicKey,payload,signature};
};
async function api(body){
 const res={status(s){this.code=s;return this},json(v){this.body=v}};
 await handle(db,null,null,body,res);return {status:res.code,json:res.body};
}
const call=(k,p)=>api(sign(k,p));
const rejected=async p=>assert.equal((await p).status,403);
async function test(){
 await control(db).set({administrator:'owner',employees:[],assignments:{},devices:[],staffOnly:true,active:false,installationAccepted:false});
 const key=make(),other=make();const code=await issue('pc2');
 const result=await Promise.all([key,other].map(k=>call(k,{op:'pair',code})));
 assert.deepEqual(result.map(r=>r.status).sort(),[200,403]);
 const winner=result[0].status===200?key:other;
 await rejected(call(make(),{op:'pair',code}));
 const msg=sign(winner,{op:'status'});
 assert.equal((await api(msg)).status,200);assert.equal((await api(msg)).status,409);
 await rejected(api({...msg,payload:{op:'list'}}));await rejected(api(sign(winner,{op:'list'},Date.now()-120000)));
 for(const op of ['attach-ft','match-bank','approve-bank','accept-installation','pause-sales','proof','ledger','activity','workstations','issue-code','deactivate','history-report','employee-login','bank-review','final-draw','credit','resume','grant-support'])await rejected(call(winner,{op}));
 await rejected(call(winner,{op:'gap',source:'whatsapp',problem:'media',message:'abc'}));
 const row={state:'approved',names:['Sample'],phones:['0700000000'],ticket:'000008',route:'a'.repeat(64),proofPath:'BANK_PRIVATE',reference:'FTBANK_PRIVATE',receiverReference:'BANK_PRIVATE',method:'BANK_PRIVATE',cents:250000,missing:[],flags:[],updatedAt:new Date()};
 const ids=['a','b','c'].map(i=>'dm4_'+i.repeat(64));
 for(const [i,channel] of ['telegram','whatsapp','imo'].entries()){
  await db.doc('dm4Orders/'+ids[i]).set({...row,channel});
  const k=i?make():winner,slot='pc'+(i+2);
  if(i)assert.equal((await call(k,{op:'pair',code:await issue(slot)})).status,200);
  const view=(await call(k,{op:'list'})).json;
  assert.equal(view.scope,channel);assert.equal(view.rows.length,1);assert.equal(view.rows[0].id,ids[i]);
  assert(!/BANK_PRIVATE|250000|reference|proofPath/.test(JSON.stringify(view)));
  await rejected(call(k,{op:'draft',id:ids[(i+1)%3]}));
  assert((await call(k,{op:'draft',id:ids[i]})).json.draft.includes('000008'));
  assert.equal((await call(k,{op:'manual',message:'sample',bytes:'fake',text:'Name: Sample'})).status,423);
 }
 const replacement=make(),next=await issue('pc2','Helen Example');
 assert.equal((await call(replacement,{op:'pair',code:next})).status,200);await rejected(call(winner,{op:'list'}));
 await call(replacement,{op:'gap',source:'telegram',problem:'media',message:'fixture'});
 assert((await db.collection('dm4Audit').get()).docs.some(d=>d.data().operator==='Helen Example'&&d.data().workstation==='pc2'&&d.data().action==='gap'));
 const expired=await issue('pc3');await control(db).update({'pairing.pc3.until':1});
 await rejected(call(make(),{op:'pair',code:expired}));
 const canceled=await issue('pc2');await admin({op:'deactivate',slot:'pc2'});await rejected(call(make(),{op:'pair',code:canceled}));
 await rejected(call(replacement,{op:'status'}));
 console.log('PASS all slots, concurrent single claim, expiration, signature, replay, banking isolation, channel scope, locked sales, audit, replacement, deactivation');
}

async function browser(){
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dm4-op-')),extension=path.resolve(process.env.OPERATOR_EXT||'tools/dan-mart/operator');
 const base='https://www.tigraylottery.com/admin/dan-mart',url=base+'?operator=1';
 for(const restart of [false,true]){
  const ctx=await chromium.launchPersistentContext(profile,{headless:true,channel:'chromium',
    args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--no-first-run']});
  try{
   ctx.setDefaultTimeout(12000);
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname;
   const js=body=>route.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body});
   if(p==='/firebase.js')return js('');
   if(p.endsWith('firebase-firestore.js'))return js('export const getFirestore=()=>{},doc=()=>{},onSnapshot=()=>()=>{};');
   if(p.endsWith('firebase-app.js'))return js('export const initializeApp=()=>({}),getApp=()=>({options:{}});');
   if(p.endsWith('firebase-auth.js'))return js(`let watch;export const getAuth=()=>({}),setPersistence=async()=>{},browserSessionPersistence={},onAuthStateChanged=(a,f)=>{watch=f;f(null)},signOut=a=>watch(a.currentUser=null),sendEmailVerification=async()=>{},signInWithEmailAndPassword=async(a,email)=>watch(a.currentUser={email,tenantId:a.tenantId,emailVerified:true,getIdToken:async()=>'fictional'});`);
   if(p==='/api/admin/approvals'){
     if(req.method()==='GET')return route.fulfill({json:{tenantId:'private',ok:true}});
     const body=req.postDataJSON();
     if(body.operatorStation)return route.fulfill(await api(body));
     return route.fulfill({json:{ok:true,...await admin(body.payload)}});
   }
   if(p==='/admin/dan-mart')return route.fulfill({path:'admin/dan-mart.html',contentType:'text/html'});
   if(['/admin/js/dan-mart.js','/admin/js/previous.js','/admin/js/dm4-login.mjs'].includes(p))return js(fs.readFileSync('.'+p,'utf8'));
   if(p==='/admin/admin.css')return route.fulfill({path:'admin/admin.css'});
   return route.abort();
  });

   for(let i=0;i<70&&!ctx.pages().some(p=>p.url()===url);i++)await new Promise(r=>setTimeout(r,100));
   const page=ctx.pages().find(p=>p.url()===url);
   assert(page,'extension should auto-open dashboard on startup');
   page.on('pageerror',e=>console.log(e.message));
   try{
    if(await page.locator('#work').count()===0)await page.reload();
    if(!restart){
     const owner=await ctx.newPage();await owner.goto(base);
     await owner.fill('#email','owner@example.invalid');await owner.fill('#password','dummy');await owner.click('#login button');
     await owner.click('#management summary');await owner.click('#staff');
     await owner.fill('[aria-label="pc2 operator name"]','Test Guest');
     await owner.getByText('Create pairing code').first().click();
     const code=await owner.locator('#assignments input[readonly]').inputValue();
     await page.fill('#pairCode',code);await page.click('#pairing button');
    }
    await page.waitForSelector('#work');assert.match(await page.innerText('#mode'),/telegram operator · PC2 · Test Guest/);
    assert(!await page.isVisible('#management'));assert(!await page.isVisible('#login'));
    assert(!await page.isVisible('#previous'));assert(!/BANK_PRIVATE/.test(await page.innerText('body')));
    if(restart){
     await admin({op:'deactivate',slot:'pc2'});await page.waitForSelector('#pairing',{timeout:20000});
     assert(!await page.isVisible('#work'));assert.equal(await page.innerText('#rows'),'');
     for(const [slot,channel] of [['pc3','whatsapp'],['pc4','imo']]){
       await page.fill('#pairCode',await issue(slot));await page.click('#pairing button');
       await page.waitForSelector('#work');assert((await page.innerText('#mode')).includes(channel+' operator'));
       await page.reload();await page.waitForSelector('#work');assert((await page.innerText('#mode')).includes(channel+' operator'));
       await admin({op:'deactivate',slot});await page.reload();await page.waitForSelector('#pairing');
       console.log('PASS paired, refreshed and deactivated '+slot);
     }
    }
    console.log('PASS browser',restart?'auto reopen, stored key, revocation cleared data':'administrator code and operator pairing');
   }catch(e){console.log((await page.locator('body').textContent({timeout:1500})).slice(0,230));throw e}
  }finally{await ctx.close()}
 }
}
test().then(browser).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>deleteApp(app));
