'use strict';
const origin='https://www.tigraylottery.com',url=origin+'/admin/dan-mart?operator=1',lotteryId='dan-mart-round-4';
async function openStation(){
 const [tab]=await chrome.tabs.query({url});
 if(!tab)await chrome.tabs.create({url});
 else await chrome.tabs.update(tab.id,{active:true});
}
chrome.runtime.onInstalled.addListener(openStation);
chrome.runtime.onStartup.addListener(openStation);
chrome.action.onClicked.addListener(openStation);
// Chrome can keep its background process alive after the last window closes.
chrome.windows.onCreated.addListener(async w=>{
 if(w.type!=='normal'||w.incognito)return;
 const normal=await chrome.windows.getAll({windowTypes:['normal']});
 if(normal.length===1)setTimeout(()=>void openStation(),900);
});
const base64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
async function credential(){
 const db=await new Promise((resolve,reject)=>{
  const r=indexedDB.open('dm4-signer',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('station');
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
 try{
  const saved=await new Promise((resolve,reject)=>{
   const r=db.transaction('station').objectStore('station').get('profile');
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  if(saved)return saved;
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const profile={key:keys.privateKey,publicKey:base64(await crypto.subtle.exportKey('spki',keys.publicKey))};
  await new Promise((resolve,reject)=>{
   const tx=db.transaction('station','readwrite');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
   tx.objectStore('station').add(profile,'profile');
  });
  return profile;
 }finally{db.close()}
}
let ready;
async function call(payload){
 if(!['pair','list','status','draft','complete','manual','correct','gap'].includes(payload?.op))return {error:'Not allowed'};
 const {key,publicKey}=await (ready??=credential().catch(e=>{ready=null;throw e}));
 const nonce=crypto.randomUUID(),at=Date.now();
 const msg=new TextEncoder().encode(JSON.stringify([lotteryId,'operator-v1',publicKey,nonce,at,payload]));
 const signature=base64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,msg));
 const response=await fetch(origin+'/api/admin/approvals',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
   headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(110000),
   body:JSON.stringify({action:'dan-mart',lotteryId,operatorStation:true,at,nonce,publicKey,payload,signature})});
 return await response.json();
}
chrome.runtime.onMessage.addListener((payload,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||sender.url!==url||sender.frameId!==0||sender.tab?.incognito)return false;
 call(payload).then(reply,()=>reply({error:'Connection unavailable. Check Chrome and internet.'}));
 return true;
});
