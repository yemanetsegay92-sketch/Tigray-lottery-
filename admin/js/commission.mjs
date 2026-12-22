import {getApp,initializeApp,getApps} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getAuth,sendPasswordResetEmail} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
const host=document.getElementById('dmBody'),notice=document.getElementById('dmNotice');
const id='dan-mart-round-4',date=t=>t?new Date(t).toLocaleString():'never';
let auth,timer,busy=false,owner;
async function api(op,args={}){
 const token=await auth.currentUser.getIdToken();
 const r=await fetch('/api/admin/approvals',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'dm4-manager',payload:{op,...args}})});
 const data=await r.json();
 if(!r.ok||!data.ok)throw Error((data.error||'Management unavailable').replaceAll('_',' '));
 return data;
}
function add(parent,tag,text){
 const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;
}
function button(parent,label,fn){
 const b=add(parent,'button',label);b.type='button';b.className='small-btn';b.style.margin='4px';
 b.onclick=()=>run(fn);return b;
}
async function mail(r){
 const name='dm4-mail-'+r.tenant;
 const a=getAuth(getApps().find(x=>x.name===name)||initializeApp(getApp().options,name));
 a.tenantId=r.tenant;
 try{await sendPasswordResetEmail(a,r.address)}
 catch{throw Error('Email delivery not confirmed. Refresh and retry the password email.')}
 return {message:'Password email requested. Check the client mailbox and spam folder.'};
}
async function run(fn){
 if(busy)return;
 busy=true;
 try{
  const r=await fn();
  if(r===false)return;
  notice.replaceChildren();
  if(r?.code){
   add(notice,'strong','Private code · 10 minutes ');
   const value=add(notice,'code',r.code);
   const b=button(notice,'Copy',async()=>{await navigator.clipboard.writeText(r.code);b.textContent='Copied';return false});
   button(notice,'Hide',()=>{notice.replaceChildren();return false});
   setTimeout(()=>{if(value.isConnected)notice.replaceChildren()},600000);
  }else notice.textContent=r?.message||'Updated';
  notice.scrollIntoView({block:'nearest'});
  await refresh();
 }catch(e){notice.textContent=e.message;notice.scrollIntoView({block:'nearest'})}
 finally{busy=false}
}
async function refresh(){
 const r=await api('report');
 if(auth.currentUser?.uid!==owner)return;
 const a=r.admin,u=r.invite,box=document.createDocumentFragment();
 const heading=t=>add(box,'h3',t),line=t=>add(box,'p',t);
 const btn=(label,fn)=>button(box,label,fn);
 const action=(label,op,args)=>btn(label,()=>confirm(label+'?')?api(op,args):false);
 const {account,price,revision}=r.payment;
 line('CBE · '+account.holderName+' · ending '+account.number.slice(-4)+' · '+price.toLocaleString()+' ETB · Staff only · '+(r.active?'Sales running':r.accepted?'Sales paused':'Sales locked'));
 btn('Refresh',async()=>({message:'Updated '+date(Date.now())}));
 btn('Download Windows package and guide',async()=>{
  const d=await api('installer');
  const link=document.createElement('a');link.href=d.url;link.referrerPolicy='no-referrer';link.click();
  return {message:'Open START HERE.html after extraction. SHA-256 '+d.hash};
 });
 if(r.active)action('Emergency pause sales','pause',{confirm:id}).className='danger';
 const settings=add(box,'details','');
 add(settings,'summary','Payment settings · CBE and ticket price');
 const fields=add(settings,'div','');fields.className='grid2';
 function input(title,value){
  const el=add(add(fields,'label',title),'input','');
  el.value=value;el.autocomplete='off';el.disabled=r.active;return el;
 }
 const number=input('CBE receiving account',account.number);number.inputMode='numeric';
 const holder=input('Account holder as printed by CBE',account.holderName);
 const amount=input('Ticket price in ETB',price);amount.inputMode='decimal';
 add(settings,'p',r.active?'Pause sales before editing.':'Reconcile pending payments first. Changes require a new receiver check and sales authorization. Prior sales keep their recorded prices.');
 if(!r.active)button(settings,'Save payment settings',()=>{
  const n=number.value.trim(),h=holder.value.trim(),value=amount.value.trim();
  if(!/^\d{13}$/.test(n)||!h||!/^\d+(?:\.\d{1,2})?$/.test(value)||Number(value)<1||Number(value)>=10000000)throw Error('Enter 13 account digits, the bank holder and a price from 1 to 9,999,999.99 ETB with up to two decimals.');
  if(!confirm('Confirm CBE '+n+' · '+h+' · '+value+' ETB? Sales will remain locked.'))return false;
  return api('save-payment',{number:n,holder:h,price:Number(value),revision,confirm:id});
 });
 heading('1 · Client administrator');
 if(!r.configured)line('Server receiving account binding is missing. Contact the deployment owner.');
 if(a){
  line(a.name+' · '+a.email+(a.disabled?' · Disabled':' · Active'));
  if(!a.disabled)btn('Send password reset',async()=>confirm('Email '+a.email+'?')?mail(await api('reset',{uid:a.uid})):false);
  action(a.disabled?'Reactivate administrator':'Disable administrator',a.disabled?'reactivate':'disable',{uid:a.uid});
 }
 if(r.retire)action('Finish deactivating prior account','retire',{uid:r.retire});
 if(r.pending){
  if(u){
   line(u.name+' · '+u.email+(u.verified?' · Verified':' · Awaiting email verification'));
   btn('Resend setup email',async()=>mail(await api('reset',{uid:u.uid})));
   if(u.verified)action(a?'Replace administrator':'Confirm administrator','confirm',{uid:u.uid,replace:!!a});
  }
  action('Cancel pending invitation','cancel',{});
 }else if(!r.active&&r.configured&&!r.retire){
  btn(a?'Replace administrator':'Create first administrator',async()=>{
   const name=prompt('Full name');
   if(!name)return false;
   const email=prompt('Client email');
   if(!email||!confirm('Send password setup to '+email+'?'))return false;
   return mail(await api('invite',{name,email,current:a?.uid||'',replace:!!a}));
  });
 }
 line('The client sets their password privately, then signs in at /admin/dan-mart and verifies their address if prompted. Refresh here to confirm.');
 heading('2 · Pair workstations and sources');
 line('Use the dashboard code in Dan Mart Operator and the source code in Pair. Compare each fingerprint before registering.');
 const registered=r.rows.every(x=>x.registered);
 for(const x of r.rows){
  const row=add(box,'div','');row.className='panel';
  add(row,'strong',x.id.toUpperCase()+' · '+x.ch+' · '+(x.name||'Unassigned'));
  add(row,'p','Dashboard '+(x.seen>Date.now()-120000?'online':x.paired?'last seen '+date(x.seen):'unpaired')+
   ' · Source '+(x.online?'online':x.registered?'last seen '+date(x.last):x.fingerprint?'pending registration':'unpaired')+' · Queue '+x.backlog);
  if(x.fingerprint)add(row,'code',x.fingerprint);
  const act=(label,op)=>button(row,label,()=>confirm(label+' on '+x.id+'?')?api(op,{slot:x.id}):false);
  if(r.registered&&x.id!=='pc1'){
   button(row,'New dashboard code',()=>{
    const name=prompt('Assigned operator name for '+x.id,x.name||'');
    return name?api('issue-code',{slot:x.id,name}):false;
   });
   if(x.until>Date.now())act('Cancel dashboard code','revoke-code');
   if(x.paired)act('Deactivate dashboard','deactivate');
  }
  if(r.registered&&!registered&&!r.accepted){
   act('New source code','source-code');
   if(x.fingerprint||x.sourceUntil>Date.now())act('Cancel source pairing','source-revoke');
  }
 }
 if(!registered&&r.rows.every(x=>x.paired&&x.fingerprint))action('Confirm four fingerprints and register sources','register',{fingerprints:Object.fromEntries(r.rows.map(x=>[x.id,x.fingerprint]))});
 heading('3 · Telegram and synchronization');
 if(registered&&!r.linked)btn('Generate Telegram link command',()=>api('telegram'));
 if(r.linked&&!r.telegramConfirmed)action('Confirm client Telegram owner '+r.owner,'confirm-telegram',{owner:r.owner,confirmed:true});
 if(r.telegramConfirmed)line('Telegram route confirmed');
 line('Open synchronization alerts · '+r.errors.length+(r.errors.length>100?' or more':''));
 for(const [channel,problem,at] of r.errors.slice(0,15))line(channel+' · '+problem+' · '+date(at));
 heading('4 · Acceptance');
 const missing=[!r.collectorVerified?'Verify the configured account in Collector on PC1':'',!a||a.disabled?'Active administrator':'',!registered?'Register four sources':'',!r.telegramConfirmed?'Telegram link':'',
 ...r.rows.flatMap(x=>[!x.paired||x.seen<Date.now()-120000?x.id+' dashboard':'',!x.online?x.ch+' connection':'',x.backlog?x.ch+' queue':'']),
 r.errors.length?'Review alerts on PC1':''].filter(Boolean);
 line(missing.length?'Outstanding · '+missing.join(' · '):'Connections checked. Verify historical totals and the bank independently.');
 if(!r.active){
  line(r.released?'Owner release confirmed. Complete final acceptance on PC1.':r.armed?'Owner release window open':'Separate owner release required. Sales remain locked.');
  if(r.armed&&!r.released&&!missing.length)action('Confirm authorized release for PC1 after reconciliation','release',{confirmed:true,confirm:id,revision});
 }
 host.replaceChildren(box);
}
export async function open(session){
 auth=session;owner=session.currentUser.uid;clearInterval(timer);notice.replaceChildren();host.replaceChildren();
 await refresh();
 timer=setInterval(async()=>{
  if(busy||document.hidden||host.closest('section').hidden||host.querySelector('details[open]'))return;
  try{await refresh()}catch{notice.textContent='Refresh failed. Connection indicators may be stale.'}
 },30000);
}
