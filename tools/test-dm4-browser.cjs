// Render the real dashboard with synthetic identities. No live HTTP traffic.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{for(const scope of ['admin']){
  const page=await browser.newPage(),errors=[];
  page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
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
  await page.fill('#find','Sample');await page.click('#lookup button');await page.click('#logout');
  await page.waitForSelector('#login');assert.equal(await page.isVisible('#work'),false);assert.deepEqual(errors,[]);
  console.log('PASS',scope);await page.close();
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
