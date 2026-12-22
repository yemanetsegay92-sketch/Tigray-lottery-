import {auth as web} from '../../firebase.js';
import {getApp,initializeApp} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getAuth,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';

const $=id=>document.getElementById(id);
const say=text=>$('note').textContent=text;
const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Addis_Ababa',year:'numeric',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const pad=n=>String(n).padStart(6,'0');
let mode,auth,initData,state,selected,timer,search='',nonce=crypto.randomUUID(),generation=0;
function showError(e){
 say(e.message);
 $('note').scrollIntoView({block:'center'});
}
function bind(id,fn,event='click'){
 $(id).addEventListener(event,async e=>{
  e.preventDefault();
  const b=e.submitter||$(id);
  if(b.disabled)return;
  b.disabled=true;say('');
  try{await fn()}catch(error){showError(error)}
  finally{b.disabled=false;if(id==='submission')$('submit').disabled=!state?.active}
 });
}
function button(el,title,fn){
 const b=document.createElement('button');b.textContent=title;el.append(b);
 b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){showError(e)}finally{b.disabled=false}};
}
async function api(op,fields={}){
 const headers={'Content-Type':'application/json'};
 if(mode!=='telegram'){
  if(!auth?.currentUser)throw Error('Please sign in first.');
  headers.Authorization='Bearer '+await auth.currentUser.getIdToken();
 }
 const res=await fetch('/api/admin/approvals',{method:'POST',headers,cache:'no-store',
  body:JSON.stringify({action:'danmart4',mode,initData,payload:{op,...fields}})});
 const data=await res.json();
 if(!data.ok)throw Error((data.error||'Request failed').replaceAll('_',' '));
 return data;
}
let checkTimer,revision=0;
function checkNumber(){
 const input=$('preferred'),s=input.value,rev=++revision;
 clearTimeout(checkTimer);input.setCustomValidity('');
 $('availability').textContent='';
 if(!s)return;
 if(!/^[0-9]{1,6}$/.test(s)||!Number(s)){
  input.setCustomValidity('Choose 000001 to 999999.');
  $('availability').textContent=input.validationMessage;return;
 }
 $('availability').textContent='Checking '+pad(s)+'…';
 checkTimer=setTimeout(async()=>{
  try{
   const result=await api('availability',{preferred:s});
   if(rev!==revision)return;
   $('availability').textContent=result.preferred+(result.available?
    (result.provisional?' · Available online. Paper tickets still need checking.':' · Available. Reserved on submission.'):
    ' · Unavailable. Choose another number or leave blank.');
  }catch{if(rev===revision)$('availability').textContent='Availability check failed. Submission will check again.'}
 },250);
}
$('preferred').oninput=checkNumber;
$('preferred').onblur=()=>{if($('preferred').value&&$('preferred').validity.valid)$('preferred').value=pad($('preferred').value)};
function status(row){
 if(row.awaiting)return state.issuing?'Payment verified · Select ticket number':'Payment verified · Ticket issuance locked';
 return row.status.toUpperCase()+(row.message?'':' · '+row.reason.replaceAll('_',' '));
}
function outcome(row){
 clearTimeout(timer);selected=row.id;
 $('confirmation').hidden=false;
 $('outcome').textContent=row.name+' · '+status(row);
 $('message').value=row.message||'';
 $('message').hidden=$('copy').hidden=!row.message;
 if(row.status==='pending'&&!row.inReview&&!row.awaiting)timer=setTimeout(async()=>{
  try{
   const next=await api('one',{id:row.id});
   if(selected===row.id){outcome(next.row);if(next.row.status!=='pending'||next.row.inReview||next.row.awaiting)await list()}
  }catch(e){showError(e)}
 },10000);
}
bind('copy',async()=>{
 try{await navigator.clipboard.writeText($('message').value);$('copy').textContent='Copied';setTimeout(()=>$('copy').textContent='COPY MESSAGE',1800)}
 catch{$('message').focus();$('message').select();say('Use Copy on the selected message.')}
});
async function review(row,approve){
 const fields={id:row.id};
 if(approve){
  if(!confirm('Confirm the completed incoming CBE payment independently against bank records, including FT, recipient, amount and exact bank time. Continue only if verified.'))return;
  const paid=prompt('Actual CBE transfer time in Ethiopia, YYYY-MM-DD HH:MM:SS');
  if(!paid)return;
  Object.assign(fields,{paid:paid.trim().replace(' ','T')+'+03:00',reference:prompt('Bank FT reference')?.trim(),
   account:prompt('Full receiving account')?.trim(),holder:prompt('Receiving account holder')?.trim().toUpperCase(),
   amount:Number(prompt('Amount received in ETB')),confirmed:true});
 }
 fields.note=prompt('Review reason (at least 8 characters, omit private bank details)')?.trim();
 if(!fields.note||!confirm((approve?(state.issuing?'Approve payment and request a ticket for ':'Verify payment and hold issuance for '):'Reject submission for ')+row.name+' · '+row.phone+'?'))return;
 outcome((await api(approve?'approve':'reject',fields)).row);await list();
}
function render(row){
 const el=document.createElement('article');$('rows').append(el);
 const text=document.createElement('p');
 text.textContent=[time.format(row.submitted),row.employee,row.source,row.name,row.phone,status(row),row.ticket||(row.preferred?'Requested '+row.preferred:''),row.reference].filter(Boolean).join(' · ');
 el.append(text);
 if(row.message||row.status==='pending')button(el,row.message?'Show confirmation':'Check status',async()=>{
  outcome((await api('one',{id:row.id})).row);$('confirmation').scrollIntoView();
 });
 if(row.awaiting&&state.active&&state.issuing)button(el,'Select ticket number',async()=>{
  const preferred=prompt('Payment already verified. Enter a ticket number or leave blank for random assignment.',row.preferred);
  if(preferred===null)return;
  if(!confirm('Issue '+(preferred?pad(preferred):'a random ticket')+' for '+row.name+' · '+row.phone+'?'))return;
  outcome((await api('choose',{id:row.id,preferred})).row);await list();$('confirmation').scrollIntoView();
 });
 if(!row.reviewable)return;
 if(row.provider){
  const p=document.createElement('p');
  p.textContent='Check.et · '+[row.provider.reference,row.provider.amount,row.provider.time,row.provider.receiver].filter(Boolean).join(' · ');el.append(p);
 }
 button(el,'View receipt',async()=>{
  const f=await api('proof',{id:row.id}),a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(f.bytes),c=>c.charCodeAt(0))],{type:f.mime}));
  a.target='_blank';a.rel='noopener';a.textContent='Open original receipt';el.append(a);
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},60000);
 });
 if(state.active){
  button(el,'Review payment',()=>review(row,true));
  button(el,'Reject',()=>review(row,false));
 }
}
async function list(after){
 const n=++generation;
 const data=await api('list',{search,after});
 if(generation!==n)return;
 state=data;$('login').hidden=true;$('logout').hidden=mode==='telegram'||mode==='manager';
 $('create').hidden=!data.uncreated;
 if(data.uncreated){$('status').textContent='General Manager · Not created';return}
 $('work').hidden=false;
 $('status').textContent=[data.role,'2,500 ETB',data.active?(data.preparing?'Submissions open · Real payment verification · No tickets issued':'Sales active'):'Sales paused or sold out'].join(' · ');
 $('cutoff').textContent='Eligible bank transfers from '+time.format(data.cutoff)+'.'+data.fraction+' EAT (Africa/Addis_Ababa)';
 $('submit').disabled=!data.active;
 $('rows').replaceChildren();data.rows.forEach(render);if(!data.rows.length)$('rows').textContent='No matching submissions';
 $('more').hidden=!data.after;
 $('manage').hidden=data.role==='employee';
 if(!$('manage').hidden){
  $('summary').textContent='DAN MART · CBE ending '+data.tail+' · '+data.sold+' tickets · '+data.revenue.toLocaleString()+' ETB · '+data.remaining+' available';
  $('bot').textContent=data.bot;
  $('staff').replaceChildren();
  for(const item of data.employees){
   const p=document.createElement('p');p.textContent=item.name+' · '+item.id+' ';
   button(p,'Revoke',async()=>{if(confirm('Remove access for '+item.name+'?')){await api('employee',{id:item.id,remove:true});await list()}});
   $('staff').append(p);
  }
  $('first').value=pad(data.range[0]);$('last').value=pad(data.range[1]);
  $('numbers').hidden=data.enabled;$('pause').hidden=!data.enabled&&!data.preparing;
  $('prepare').hidden=data.role!=='generalAdmin'||data.enabled||data.preparing;
  $('start').hidden=data.role!=='generalAdmin'||data.enabled;
 }
}
bind('latest',()=>{search=$('search').value='';return list()});
bind('lookup',()=>{search=$('search').value.trim();return list()},'submit');
bind('more',()=>list(state.after));
bind('grant',async()=>{
 const key=$('identity').value.trim().replace(/^telegram:/,'');
 await api('employee',{name:$('employee').value.trim(),...(key.includes('@')?{email:key}:{id:'telegram:'+key})});
 $('grant').reset();await list();
},'submit');
bind('numbers',async()=>{
 if(!confirm('Confirm this entire range is reserved for online sales and contains no paper tickets.'))return;
 await api('range',{start:$('first').value,end:$('last').value,confirmed:true});await list();
},'submit');
bind('prepare',async()=>{
 if(!confirm('Open submissions with real Check.et verification? Verified payments will be locked to their requests. No tickets will be issued.'))return;
 await api('prepare',{confirmed:true,series:state.series});await list();
});
bind('pause',async()=>{await api('pause');await list()});
bind('start',async()=>{
 if(!confirm('Real sales authorized? Confirm the range '+state.range.map(pad).join(' – ')+' is reserved exclusively for online tickets.'))return;
 await api('start',{series:state.series,confirmed:true,confirm:prompt('Type danmart4 to activate real sales'),number:prompt('Confirm full CBE receiving account')});await list();
});
$('date').value=new Date(Date.now()+10800000).toISOString().slice(0,10);
bind('report',async()=>{
 const {rows}=await api('daily',{date:$('date').value});
 $('daily').textContent=rows.map(r=>r.employee+' · '+r.tickets+' tickets · '+r.total+' ETB').join('\n')||'No approved sales';
});
bind('provision',async()=>{
 if(!confirm('Create the paused lottery now? This permanently fixes its payment cutoff.'))return;
 await api('create',{email:$('owner').value.trim(),number:$('receiver').value.trim()});$('provision').reset();await list();
},'submit');
$('submission').oninput=()=>nonce=crypto.randomUUID();
function attach(e,files){
 if(!files?.length)return;
 e.preventDefault();
 if(files.length!==1)return say('Select one receipt.');
 const transfer=new DataTransfer();transfer.items.add(files[0]);$('file').files=transfer.files;nonce=crypto.randomUUID();
}
document.onpaste=e=>{if(!$('work').hidden)attach(e,e.clipboardData?.files)};
$('receipt').ondragover=e=>e.preventDefault();
$('receipt').ondrop=e=>attach(e,e.dataTransfer.files);
bind('submission',async()=>{
 const file=$('file').files[0];
 if(file.size>(file.type==='application/pdf'?2097152:430080))throw Error('Receipt exceeds the upload size limit.');
 const key=nonce,preferred=$('preferred').value,name=$('customer').value,phone=$('phone').value;
 say('Checking receipt…');
 const bytes=await new Promise((resolve,reject)=>{
  const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
 });
 const {row}=await api('submit',{name,phone,preferred,bytes,nonce:key});
 if(key===nonce){$('submission').reset();checkNumber();nonce=crypto.randomUUID()}
 say('');outcome(row);$('confirmation').scrollIntoView();search=$('search').value='';await list();
},'submit');
let staff;
bind('signin',async()=>{
 mode=$('mode').value;auth=mode==='staff'?staff:web;
 await signInWithEmailAndPassword(auth,$('email').value.trim(),$('pass').value);
 $('pass').value='';await list();
},'submit');
bind('logout',async()=>{await signOut(auth);location.reload()});
async function boot(){
 if(location.search==='?manager=1'){
  mode='manager';auth=(await import('./firebase-admin-browser.js')).auth;
  await auth.authStateReady();if(!auth.currentUser)throw Error('Sign in through the General Manager dashboard first.');
 }else if(new URLSearchParams(location.hash.slice(1)).has('tgWebAppData')){
  mode='telegram';
  await new Promise((resolve,reject)=>{
   const script=document.createElement('script');script.src='https://telegram.org/js/telegram-web-app.js';
   script.onload=resolve;script.onerror=()=>reject(Error('Reopen the existing Telegram bot.'));document.head.append(script);
  });
  const tg=window.Telegram.WebApp;initData=tg.initData;tg.ready();tg.expand();
 }else{
  const policy=await fetch('/api/admin/approvals?dm4Auth=1',{cache:'no-store'}).then(r=>r.json());
  if(!policy.ok||!policy.tenantId)throw Error('Staff login unavailable.');
  staff=getAuth(initializeApp(getApp().options,'danmart4-staff-'+policy.tenantId));staff.tenantId=policy.tenantId;
  await setPersistence(staff,browserSessionPersistence);await web.authStateReady();
  $('login').hidden=false;$('status').textContent='2,500 ETB per ticket';
  mode=staff.currentUser?'staff':'web';auth=mode==='staff'?staff:web;
  if(!auth.currentUser)return;
 }
 await list();
}
boot().catch(showError);
