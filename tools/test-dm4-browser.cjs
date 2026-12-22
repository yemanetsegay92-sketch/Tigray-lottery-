// Render the real dashboard with synthetic identities. No live HTTP traffic.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{for(const scope of ['admin']){
  const page=await browser.newPage(),errors=[];
  page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
  let review=false,approved;
  await page.route('**/*',route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname;
   const js=body=>route.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body});
   if(p==='/firebase.js')return js('');
   if(p.endsWith('firebase-firestore.js'))return js('export const getFirestore=()=>{},doc=()=>{},onSnapshot=()=>()=>{};');
   if(p.endsWith('firebase-app.js'))return js('export const initializeApp=()=>({}),getApp=()=>({options:{}});');
   if(p.endsWith('firebase-auth.js'))return js(`let watch;export const getAuth=()=>({}),setPersistence=async()=>{},browserSessionPersistence={},onAuthStateChanged=(a,f)=>{watch=f;f(null)},signOut=a=>watch(a.currentUser=null),sendEmailVerification=async()=>{},signInWithEmailAndPassword=async(a,email)=>watch(a.currentUser={email,tenantId:a.tenantId,emailVerified:true,getIdToken:async()=>'fictional'});`);
   if(p==='/api/admin/approvals'){
     if(req.method()==='GET')return route.fulfill({json:{tenantId:'private',ok:true}});
     const payload=req.postDataJSON().payload;
     if(review&&payload.op==='list')return route.fulfill({json:{ok:true,role:'administrator',scope:'admin',enabled:true,totals:{review:1},rows:[{id:'sample',names:['Demo Guest'],phones:['0700000000'],channel:'telegram',route:'sample',at:1,flags:[],missing:[],state:'review',hasProof:true,reference:'FT12345678'}],sources:[],gaps:[]}});
     if(payload.op==='match-bank')return route.fulfill({json:{ok:true,cents:250000,version:'checked',needsTrace:payload.receiverReference.startsWith('YOAS-'),internalReference:payload.receiverReference,state:'pending',tail:'8013'}});
     if(payload.op==='approve-bank'){approved=payload;return route.fulfill({json:{ok:true,ticket:'001234'}})}
     return route.fulfill({json:{ok:true,role:scope==='admin'?'administrator':'employee',scope,enabled:false,totals:{review:0},rows:[],sources:[],gaps:[],total:0}});
   }
   if(p==='/admin/dan-mart')return route.fulfill({path:'admin/dan-mart.html',contentType:'text/html'});
   if(['/admin/js/dan-mart.js','/admin/js/previous.js','/admin/js/dm4-login.mjs'].includes(p))return js(fs.readFileSync('.'+p,'utf8'));
   if(p==='/admin/admin.css')return route.fulfill({path:'admin/admin.css'});
   return route.abort();
  });
  await page.goto('https://example.invalid/admin/dan-mart');
  await page.fill('#email',scope+'@example.invalid');await page.fill('#password','fictional');await page.check('#rememberName');await page.click('#login button');
  await page.waitForSelector('#work');assert.match(await page.innerText('#mode'),/Inactive/);
  assert.equal(await page.isVisible('#management'),scope==='admin');assert.equal(await page.isVisible('#previous'),scope==='admin');
  assert.equal(await page.locator('#otp').count(),0);
  assert.equal(await page.locator('#createEmployee').count(),0);
  review=true;await page.click('#refresh');await page.getByText('Verify incoming payment').click();
  const field=n=>page.locator('#bankForm [name='+n+']');
  await field('receiverReference').fill('FT12345679');await page.click('#matchCredit');
  await field('amount').fill('2500');await field('holder').fill('DAN MART');await field('account').fill('0000000008013');
  await field('paid').fill('2026-12-22T14:20');await field('note').fill('Fictional bank test with verified link');
  await field('confirmed').check();page.once('dialog',d=>d.accept());await page.click('#bankApprove');
  await page.waitForSelector('#bank',{state:'hidden'});assert.equal(approved.version,'checked');
  assert.equal(approved.paidMs,Date.parse('2026-12-22T11:20:00Z'));assert.equal(approved.senderReference,'FT12345678');
  assert.equal(approved.receiverReference,'FT12345679');assert(approved.confirmed);
  await page.getByText('Verify incoming payment').click();
  const internal='YOAS-00000000-0000-4000-8000-000000000001';
  await field('receiverReference').fill(internal);await page.click('#matchCredit');await page.waitForSelector('#internalChecks');
  await field('amount').fill('2500');await field('holder').fill('DAN MART');await field('account').fill('0000000008013');
  await field('paid').fill('2026-12-22T14:20');await field('note').fill('Reviewed fictional payment notification');
  await field('confirmed').check();await page.click('#bankApprove');assert.equal(approved.receiverReference,'FT12345679');
  await field('statementTrace').fill('Trace102345');await field('originalChecked').check();
  page.once('dialog',d=>d.accept());await page.click('#bankApprove');await page.waitForSelector('#bank',{state:'hidden'});
  assert.equal(approved.receiverReference,internal);assert(approved.originalChecked);
  await page.fill('#find','Sample');await page.click('#lookup button');await page.click('#logout');
  await page.waitForSelector('#login');assert.equal(await page.isVisible('#work'),false);assert.deepEqual(errors,[]);
  console.log('PASS',scope);await page.close();
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
