'use strict';
const http=require('node:http');
const net=require('node:net');
const fs=require('node:fs');
const path=require('node:path');
const {LOCAL_PROJECT_ID,assertLocalEmulatorEnvironment,assertLocalUrl}=require('../../lib/local-emulator-guard');
const ROOT=path.resolve(__dirname,'../..');
const HOST='127.0.0.1',PORT=4174;
const FIREBASE_SDK_BASE='https://www.gstatic.com/firebasejs/12.2.1/';
const LOCAL_SDK_ROUTES={
 '/__local/firebase-app.js':'firebase-app.js',
 '/__local/firebase-auth.js':'firebase-auth.js',
 '/__local/firebase-firestore.js':'firebase-firestore.js'
};

delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
Object.assign(process.env,{
 LOCAL_EMULATOR_ONLY:'true',GCLOUD_PROJECT:LOCAL_PROJECT_ID,GOOGLE_CLOUD_PROJECT:LOCAL_PROJECT_ID,
 FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099',
 METADATA_SERVER_DETECTION:'none',
 FIREBASE_CONFIG:JSON.stringify({projectId:LOCAL_PROJECT_ID}),VERCEL_ENV:'preview',
 WALLET_PRODUCTION_MUTATIONS_ENABLED:'false',WALLET_REGISTRATION_ENABLED:'false',
 WALLET_DEPOSITS_ENABLED:'false',WALLET_PURCHASES_ENABLED:'false',WALLET_REFUNDS_ENABLED:'false',
 WALLET_SETTLEMENTS_ENABLED:'false',WALLET_AUTO_DEPOSITS_ENABLED:'false',
 WALLET_STAGING_MUTATIONS_ENABLED:'false',CBE_WALLET_RECEIVING_ACCOUNT:'1000000000001',
 CBE_WALLET_RECEIVER_NAME:'Tigray Lottery Local',CHECK_ET_API_KEY:'local-mock-no-charge',
 PAYMENT_PROOF_TOKEN_SECRET:'local-only-synthetic-receipt-token-secret-2026',
 CUSTOMER_PASSWORD_RECOVERY_ENABLED:'true',
 CUSTOMER_RECOVERY_RATE_LIMIT_PEPPER:'local-only-synthetic-recovery-rate-limit',
 CHECK_ET_API_URL:`http://${HOST}:${PORT}/mock/checket`
});
assertLocalEmulatorEnvironment();
const {COLLECTION,deliverCustomerRecovery}=require('../../functions/customer-password-recovery');
const recoveryDb=require('../../api/telegram/_lib').adminDb();
const recoveryMailbox=new Map();
recoveryDb.collection(COLLECTION).where('state','==','queued').onSnapshot(snapshot=>{
 for(const job of snapshot.docs)deliverCustomerRecovery(recoveryDb,job.ref,{
  getDefaultAuth:()=>require('firebase-admin/auth').getAuth(),
  origin:`http://${HOST}:${PORT}`,
  sendMail:async(email,link)=>{
   const url=assertLocalUrl(link);
   if(url.port!==String(PORT)||url.pathname!=='/customer-password-reset.html')throw new Error('Unsafe emulator recovery link.');
   recoveryMailbox.set(email,link);
  }
 }).catch(()=>console.error('Local recovery job failed.'));
},()=>console.error('Local recovery watcher failed.'));

// Local-only private receipt storage. It exercises the production receipt
// token, MIME/header, copy/finalize and OCR paths without contacting GCS.
const localReceiptFiles=new Map();
function localStorageFile(filePath){return {
 path:filePath,
 async generateSignedPostPolicyV4({fields={}}){return [{url:`http://${HOST}:${PORT}/__local/receipt-upload`,fields:{...fields,key:filePath}}]},
 async getMetadata(){const entry=localReceiptFiles.get(filePath);if(!entry)throw Object.assign(new Error('missing'),{code:404});return [{
  size:String(entry.buffer.length),contentType:entry.mime,metadata:{proofsession:entry.proofsession},md5Hash:'local-synthetic-md5',generation:'1'
 }]},
 async download(options={}){const entry=localReceiptFiles.get(filePath);if(!entry)throw Object.assign(new Error('missing'),{code:404});
  const start=Number(options.start||0),end=options.end==null?entry.buffer.length-1:Number(options.end);return [entry.buffer.subarray(start,end+1)];},
 async copy(target){const entry=localReceiptFiles.get(filePath);if(!entry)throw Object.assign(new Error('missing'),{code:404});
  if(localReceiptFiles.has(target.path))throw Object.assign(new Error('exists'),{code:412});
  localReceiptFiles.set(target.path,{...entry,buffer:Buffer.from(entry.buffer)});return [target];},
 async delete(){localReceiptFiles.delete(filePath)},
 async getSignedUrl(){return [`http://${HOST}:${PORT}/__local/receipt-file?path=${encodeURIComponent(filePath)}`]}
};}
require('firebase-admin/storage').getStorage=()=>({bucket:()=>({file:localStorageFile})});

const nativeFetch=globalThis.fetch;
globalThis.fetch=(input,options)=>{
 const raw=typeof input==='string'||input instanceof URL?input:input?.url;
 assertLocalUrl(raw);
 return nativeFetch(input,options);
};
// Initialize the Admin SDK only after emulator-only environment validation.
require('../../api/telegram/_lib').adminDb();

function portOpen(port){return new Promise(resolve=>{
 const socket=net.createConnection({host:HOST,port});
 const done=value=>{socket.destroy();resolve(value)};
 socket.setTimeout(800);socket.once('connect',()=>done(true));socket.once('timeout',()=>done(false));socket.once('error',()=>done(false));
});}
async function emulatorHealth(){
 const [firestore,auth]=await Promise.all([portOpen(8080),portOpen(9099)]);
 return {ok:firestore&&auth,projectId:LOCAL_PROJECT_ID,firestore,auth};
}
function json(res,status,data){res.statusCode=status;res.setHeader('content-type','application/json; charset=utf-8');res.end(JSON.stringify(data));}
async function body(req){
 const parts=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>1024*1024)throw Object.assign(new Error('Request too large.'),{statusCode:413});parts.push(chunk);}
 if(!parts.length)return {};
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw Object.assign(new Error('Invalid JSON.'),{statusCode:400});}
}
async function multipart(req){
 const type=String(req.headers['content-type']||''),match=type.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
 if(!match)throw Object.assign(new Error('Multipart boundary is missing.'),{statusCode:400});
 const boundary=Buffer.from('--'+(match[1]||match[2]));const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>3*1024*1024)throw Object.assign(new Error('Receipt upload too large.'),{statusCode:413});chunks.push(chunk);}
 const input=Buffer.concat(chunks),parts=[];let cursor=0;
 while((cursor=input.indexOf(boundary,cursor))!==-1){cursor+=boundary.length;if(input.subarray(cursor,cursor+2).toString()==='--')break;
  if(input.subarray(cursor,cursor+2).toString()==='\r\n')cursor+=2;const headerEnd=input.indexOf(Buffer.from('\r\n\r\n'),cursor);if(headerEnd<0)break;
  const headers=input.subarray(cursor,headerEnd).toString('utf8'),next=input.indexOf(boundary,headerEnd+4);if(next<0)break;
  const data=input.subarray(headerEnd+4,Math.max(headerEnd+4,next-2));const name=headers.match(/name="([^"]+)"/)?.[1];
  if(name)parts.push({name,filename:headers.match(/filename="([^"]*)"/)?.[1],mime:headers.match(/Content-Type:\s*([^\r\n]+)/i)?.[1]?.trim(),data});cursor=next;
 }
 const field=name=>parts.find(x=>x.name===name)?.data.toString('utf8')||'',file=parts.find(x=>x.name==='file');
 if(!file)throw Object.assign(new Error('Receipt file is missing.'),{statusCode:400});
 return {path:field('key'),proofsession:field('x-goog-meta-proofsession'),mime:file.mime||field('Content-Type'),buffer:file.data};
}
function adapt(res){
 res.status=code=>{res.statusCode=code;return res};
 res.json=value=>{res.setHeader('content-type','application/json; charset=utf-8');res.end(JSON.stringify(value));return res};
 res.send=value=>{res.end(value);return res};
 return res;
}
async function api(req,res,modulePath){
 req.body=await body(req);return require(modulePath)(req,adapt(res));
}
async function mockCheckEt(req,res){
 const input=await body(req),reference=String(input.transaction_number||'').toUpperCase();
 const fixtures={
  FTLOCALDEPOSIT01:{amount:100,payer:'Local Customer One'},
  FTLOCALDEPOSIT02:{amount:100,payer:'Local Customer Two'},
  FTLOCALSTANDARD01:{amount:50,payer:'Local Customer One'}
 };
 const fixture=fixtures[reference];
 if(!fixture)return json(res,404,{success:false,exists:false,duplicate:false,code:'not_found',data:{bank:'cbe',transaction_number:reference}});
 return json(res,200,{success:true,exists:true,duplicate:false,code:'verified',data:{
  bank:'cbe',transaction_number:reference,verification_method:'official',receipt:{status:'completed',
   amount:fixture.amount,currency:'ETB',payer_name:fixture.payer,receiver_name:'Tigray Lottery Local',
   receiver_account:'1000000000001',transaction_date:new Date().toISOString()}
 }});
}
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.ico':'image/x-icon'};
function staticPath(urlPath){
 if(LOCAL_SDK_ROUTES[urlPath])return path.join(ROOT,'node_modules/firebase',LOCAL_SDK_ROUTES[urlPath]);
 if(urlPath==='/firebase.js')return path.join(ROOT,'firebase.local.js');
 if(urlPath==='/local-login'||urlPath==='/local-login.html')return path.join(ROOT,'tools/local/local-login.html');
 let relative=urlPath==='/'?'index.html':decodeURIComponent(urlPath).replace(/^\/+/, '');
 if(!path.extname(relative))relative+='.html';
 const resolved=path.resolve(ROOT,relative);
 return resolved.startsWith(ROOT+path.sep)?resolved:null;
}
function localizeBrowserImports(source){
 return String(source)
  .replaceAll(FIREBASE_SDK_BASE+'firebase-app.js','/__local/firebase-app.js')
  .replaceAll(FIREBASE_SDK_BASE+'firebase-auth.js','/__local/firebase-auth.js')
  .replaceAll(FIREBASE_SDK_BASE+'firebase-firestore.js','/__local/firebase-firestore.js')
  .replaceAll('https://telegram.org/js/telegram-web-app.js','/__local/telegram-web-app.js');
}
const server=http.createServer(async(req,res)=>{
 try{
  const host=String(req.headers.host||'').split(':')[0];
  if(!['127.0.0.1','localhost'].includes(host))return json(res,403,{ok:false,error:'Local server rejects non-local hosts.'});
  const url=new URL(req.url,`http://${HOST}:${PORT}`);
  if(url.pathname==='/__local/health'){
   const health=await emulatorHealth();return json(res,health.ok?200:503,health);
  }
  if(url.pathname==='/mock/checket'&&req.method==='POST')return await mockCheckEt(req,res);
  if(url.pathname==='/__local/receipt-upload'&&req.method==='POST'){
   const upload=await multipart(req);if(!upload.path||!upload.proofsession)return json(res,400,{ok:false,error:'Invalid local receipt upload.'});
   localReceiptFiles.set(upload.path,upload);res.statusCode=204;return res.end();
  }
  if(url.pathname==='/__local/receipt-file'&&req.method==='GET'){
   const entry=localReceiptFiles.get(String(url.searchParams.get('path')||''));if(!entry)return json(res,404,{ok:false,error:'Receipt not found.'});
   res.setHeader('content-type',entry.mime);return res.end(entry.buffer);
  }
  if(url.pathname==='/__local/telegram-web-app.js'&&req.method==='GET'){
   res.setHeader('content-type','text/javascript; charset=utf-8');
   res.setHeader('cache-control','no-store');
   return res.end('window.Telegram=undefined;');
  }
  if(url.pathname==='/__local/recovery-mail'&&req.method==='GET'){
   const link=recoveryMailbox.get(url.searchParams.get('email'));
   return json(res,link?200:404,{link});
  }
  if(url.pathname==='/api/customer/create-request'&&req.method==='POST')return await api(req,res,'../../api/customer/create-request');
  if(url.pathname==='/api/admin/approvals'&&req.method==='GET'&&url.searchParams.get('adminAuth')==='1'){
   req.query={adminAuth:'1'};return await require('../../api/admin/approvals')(req,adapt(res));
  }
  if(url.pathname==='/api/admin/approvals'&&req.method==='POST')return await api(req,res,'../../api/admin/approvals');
  if(!['GET','HEAD'].includes(req.method))return json(res,405,{ok:false,error:'Local route not enabled.'});
  const file=staticPath(url.pathname);
  if(!file||!fs.existsSync(file)||!fs.statSync(file).isFile())return json(res,404,{ok:false,error:'Not found.'});
  res.statusCode=200;res.setHeader('cache-control','no-store');res.setHeader('content-type',MIME[path.extname(file).toLowerCase()]||'application/octet-stream');
  if(req.method==='HEAD')return res.end();
  const extension=path.extname(file).toLowerCase();
  if(extension==='.js'||extension==='.mjs'||extension==='.html')return res.end(localizeBrowserImports(fs.readFileSync(file,'utf8')));
  fs.createReadStream(file).pipe(res);
 }catch(error){console.error('local server request failed',{message:error?.message,statusCode:error?.statusCode});if(!res.headersSent)json(res,Number(error?.statusCode)||500,{ok:false,error:String(error?.message||'Local request failed.')});else res.end();}
});
server.listen(PORT,HOST,()=>console.log(`Local Tigray Lottery: http://${HOST}:${PORT}`));
