import {identifier,remember} from './dm4-login.mjs';
import './previous.js';
import {getFirestore,doc,onSnapshot} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import '../../firebase.js';
import {getApp,initializeApp} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getAuth,onAuthStateChanged,sendEmailVerification,signInWithEmailAndPassword,signOut,
  browserSessionPersistence,setPersistence} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
const online=['/danmart','/danmart-test'].includes(location.pathname)?location.pathname.slice(1):'';
const policy=await fetch('/api/admin/approvals?dm4Auth=1',{cache:'no-store'}).then(r=>r.json());
const tenantId=policy.tenantId;
if(!policy.ok||!tenantId||!/^[a-zA-Z0-9-]{1,128}$/.test(tenantId)){
 document.getElementById('notice').textContent='Staff login temporarily unavailable.';
 document.getElementById('login').hidden=true;
 throw Error('Staff login unavailable');
}
const manager=online==='danmart-test'&&location.search==='?manager=1';
const auth=manager?(await import('./firebase-admin-browser.js')).auth:getAuth(initializeApp(getApp().options,'dm4-staff-'+tenantId+online));
if(tenantId&&!manager)auth.tenantId=tenantId;
const $=id=>document.getElementById(id),notice=s=>$('notice').textContent=s;
let unsubscribe,subscribed,debounce,expiry,sequence=0;
let epoch=0,page=null,proofUrl,request=crypto.randomUUID(),poll;
const date=t=>t?new Date(t).toLocaleString():'no signal';
function clearProof(){
  $('proof').close();$('viewer').replaceChildren();
  if(proofUrl)URL.revokeObjectURL(proofUrl);
}
function hide(){
  if(online)desktop?.clear();
  if($('bank').open)$('bank').close();
  unsubscribe?.();subscribed=null;clearTimeout(debounce);clearTimeout(expiry);sequence++;
  $('log').replaceChildren();$('health').textContent='';$('support').hidden=true;$('assignments').replaceChildren();$('management').hidden=true;
  $('work').hidden=true;previous.reset();clearProof();clearInterval(poll);
  for(const name of ['rows','gaps','sources'])$(name).replaceChildren();
  for(const id of ['mode','totals','stamp','sync'])$(id).textContent='';$('submit').reset();search='';$('find').value='';page=null;
}
const operator=location.search==='?operator=1'||!!(online&&!location.search&&localStorage.getItem(online+'-station'));
const signer=online&&operator?await import('./online-signer.mjs'):null;
let locked=false,revision,lastRefresh=0;
function stationCall(payload){
  const id=crypto.randomUUID(),n=epoch;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish({error:'Check the operator extension, internet and Chrome profile.'}),['manual','correct','complete'].includes(payload.op)?115000:16000);
    function finish(result){
      clearTimeout(timer);window.removeEventListener('message',receive);
      if(n!==epoch)return reject(Error('Session changed.'));
      if(result?.ok)return resolve(result);
      if(['station_revoked','station_signature','not_installed'].includes(result?.error)){
        locked=true;epoch++;hide();$('pairing').hidden=false;
      }
      const status={station_revoked:'Inactive. Ask the administrator for a pairing code.',station_signature:'Check the Windows clock and refresh.',invalid_pairing:'Code invalid, expired or already used.',not_installed:'Administrator setup must finish first.'};
      reject(Error(status[result?.error]||result?.error||'Open this page in the paired Chrome profile.'));
    }
    function receive(e){
      if(e.source===window&&e.origin===location.origin&&e.data?.type==='dm4-answer'&&e.data.id===id)finish(e.data.result);
    }
    if(signer){signer.call(payload).then(finish,()=>finish({error:'Check your connection and retry.'}));return}
    window.addEventListener('message',receive);
    window.postMessage({type:'dm4-request',id,payload},location.origin);
  });
}
async function api(payload){
  if(operator)return stationCall(payload);
  const user=auth.currentUser,n=epoch;
  if(!user)throw Error('Sign in again.');
  const token=await user.getIdToken();
  const r=await fetch('/api/admin/approvals',{method:'POST',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({action:online?'danmart-online':'dan-mart',lotteryId:online||'dan-mart-round-4',manager,payload})});
  if(epoch!==n||user!==auth.currentUser)throw Error('Session changed.');
  const data=await r.json();
  if(!r.ok||!data.ok){
    if((online?[401,403]:[401,403,423]).includes(r.status)){hide();$('support').hidden=!!online||!auth.currentUser;}
    throw Error(data.error||'Unavailable');
  }
  return data;
}
const run=fn=>async e=>{
  e?.preventDefault();
  try{await fn();}catch(error){notice(error.message||'Please check the connection and refresh.');}
};
function button(node,label,fn){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=run(fn);node.append(b);
}
async function inspect(id){
  const {mime,bytes}=await api({op:'proof',id});
  clearProof();
  proofUrl=URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes),x=>x.charCodeAt(0))],{type:mime}));
  const el=document.createElement(mime==='application/pdf'?'a':'img');
  if(el.tagName==='A'){el.href=proofUrl;el.textContent='View original PDF';el.target='_blank';el.rel='noopener noreferrer';}
  else el.src=proofUrl;
  $('viewer').append(el);$('proof').showModal();
}
let selectedBank,matchedBank;
const bankForm=$('bankForm'),bankFields=bankForm.elements;
function resetCredit(){
 matchedBank=null;$('bankDetails').disabled=true;$('bankDetails').hidden=true;$('bankMessage').textContent='';
 bankFields.confirmed.checked=false;bankFields.originalChecked.checked=false;bankFields.statementTrace.value='';
}
function openBank(r){
 bankForm.reset();resetCredit();
 selectedBank={id:r.id,at:r.at};
 $('bankCustomer').textContent=[r.channel,r.route,...r.names,...r.phones,r.alert,...r.flags].join(' · ');
 bankFields.senderReference.value=r.reference||'';
 $('bank').showModal();
}
$('bank').onclose=()=>{selectedBank=null;resetCredit();bankForm.reset();$('bankCustomer').textContent=''};
$('closeBank').onclick=()=>$('bank').close();
for(const k of ['senderReference','receiverReference'])bankFields[k].oninput=resetCredit;
const bankRefs=()=>({senderReference:bankFields.senderReference.value.trim().toUpperCase(),receiverReference:bankFields.receiverReference.value.trim().toUpperCase()});
$('matchCredit').onclick=async()=>{
 const selected=selectedBank,refs=bankRefs();resetCredit();
 try{
   const m=await api({op:'match-bank',...selected,...refs});
   if(selected!==selectedBank||JSON.stringify(refs)!==JSON.stringify(bankRefs()))return;
   matchedBank={...selected,...refs,version:m.version};
   $('internalChecks').disabled=!m.needsTrace;$('internalChecks').hidden=!m.needsTrace;
   $('bankMessage').textContent=(m.needsTrace?'Internal YOAS ID '+m.internalReference+' · FT unavailable':'Bank FT '+(m.bankReference||refs.receiverReference))+' · '+m.cents/100+' ETB · account ending '+m.tail+' · '+m.state+
     (m.paidMs?' · Ethiopia '+new Date(m.paidMs+10800000).toISOString().slice(0,19).replace('T',' '):' · Check the exact bank time independently.');
   $('bankDetails').disabled=false;$('bankDetails').hidden=false;
 }catch(e){$('bankMessage').textContent=e.message;}
};
bankForm.onsubmit=async e=>{
 e.preventDefault();
 if(!matchedBank||!selectedBank||!confirm('Permanently consume the linked payment and assign one ticket for '+$('bankCustomer').textContent+'?'))return;
 $('bankApprove').disabled=true;
 try{
  const v=await api({op:'approve-bank',...matchedBank,amount:Number(bankFields.amount.value),currency:'ETB',
    statementTrace:bankFields.statementTrace.value,originalChecked:bankFields.originalChecked.checked,account:bankFields.account.value.trim(),holder:bankFields.holder.value.trim().toUpperCase(),
    paidMs:Date.parse(bankFields.paid.value+'+03:00'),note:bankFields.note.value,confirmed:bankFields.confirmed.checked});
  $('bank').close();notice('Approved · ticket '+v.ticket);await desktop?.result(v);await refresh();
 }catch(err){$('bankMessage').textContent=err.message+' · Refresh the request before retrying.'}
 finally{$('bankApprove').disabled=false}
};
async function review(op,row){
  const note=prompt('Enter the reason for this decision. Omit bank and customer details.');
  if(!note)return;
  await api({op,id:row.id,at:row.at,note});await refresh();
}
let saveName=false;
let search="",gapPage=null,browsing=false;
async function refresh(after,gapAfter){
  const seq=++sequence,n=epoch,v=await api({op:'list',search,filter:$('filter').value,after,gapAfter});
  if(epoch!==n||seq!==sequence)return;
  if(saveName){
    saveName=false;
    if(!remember(auth.currentUser,v.scope,tenantId,()=>localStorage))notice('Username could not be saved. Use your staff email next time.');
    $('rememberName').checked=false;
  }

  $('ticketPrice').textContent=v.price+' ETB per ticket';
  $('acceptOffice').dataset.revision=v.paymentRevision;
  $('acceptOffice').hidden=!!online||v.role!=='administrator'||!v.canLaunch||v.running;
  $('pauseOffice').hidden=v.role!=='administrator'||!v.running;
  $('management').hidden=v.role!=='administrator';
  for(const option of $('source').options)option.disabled=v.scope!=='admin'&&option.value!==v.scope;
  if(v.scope!=='admin')$('source').value=v.scope;
  if(!online&&!operator&&subscribed!==v.scope){
    unsubscribe?.();subscribed=v.scope;
    unsubscribe=onSnapshot(doc(getFirestore(auth.app),'dm4Signals',v.scope),{includeMetadataChanges:true},snap=>{
      $('sync').textContent=snap.metadata.fromCache?'Reconnecting · check before entry':'Live sync · '+v.scope;
      clearTimeout(debounce);
      debounce=setTimeout(()=>{if(!browsing&&!document.hidden)void run(refresh)();},400);
    },()=>{$('sync').textContent='Live updates unavailable · periodic refresh only';});
  }
  browsing=!!(after||gapAfter);
  $('mode').textContent=(v.scope==='admin'?'Administrator':v.scope+' operator')+(operator?' · '+v.workstation.toUpperCase()+' · '+v.operator:'')+' · '+(v.enabled?'Configured · server verifies every request':'Inactive');
  $('submitButton').disabled=!v.enabled;desktop?.sync(v);
  previous.visible(v.role==='administrator');
  $('totals').textContent=Object.entries(v.totals).map(([label,n])=>label+' '+n).join(' · ');
  $('sources').replaceChildren();$('gaps').replaceChildren();
  for(const s of v.sources){
    const d=document.createElement('div');
    d.textContent=[s.channel,!s.online||Date.now()-s.at>120000?'CHECK CONNECTION':'connected',
      'unread '+(s.unread??'unknown'),date(s.at)].join(' · ');
    $('sources').append(d);
  }
  for(const s of v.gaps){
    const d=document.createElement('div');
    const detail=s.thread?[s.thread,s.count+' unread','observed row '+s.position,s.stable?'linked ID':'verify manually']:[];
    d.textContent=[s.channel,s.problem,...detail,date(s.at)].join(' · ');
    if(v.role==='administrator')button(d,'Resolve gap',()=>review('resolve-gap',s));
    $('gaps').append(d);
  }
  gapPage=v.gapAfter;$('olderGaps').hidden=!gapPage;
  if(!v.gaps.length)$('gaps').append('No open alerts recorded. Check connection warnings above.');
  $('rows').replaceChildren();
  for(const r of v.rows){
    const row=$('rows').insertRow();
    for(const value of [date(r.at),r.channel+' · '+r.route,[...r.names,...r.phones].join(' / '),
      [r.internalReference?'Internal '+r.internalReference:'',r.reference?'Sender '+r.reference:'',r.receiverReference?'CBE '+r.receiverReference:'',r.amount==null?'':r.amount/100+' ETB',r.method].filter(Boolean).join(' · '),
      [r.state,r.alert,...r.flags,...r.missing.map(m=>'missing '+m),r.ticket].filter(Boolean).join(' · ')])
      row.insertCell().textContent=value;
    const actions=row.insertCell();
    if(r.hasProof)button(actions,'Receipt',()=>inspect(r.id));
    if(r.state==='incomplete')button(actions,'Complete',()=>{
      $('submit').reset();request=crypto.randomUUID();
      $('submit').dataset.attach=JSON.stringify({id:r.id,at:r.at});
      $('submit').parentElement.open=true;
      $('target').textContent='Complete '+r.channel+' · '+r.route+' · missing '+r.missing.join(', ');
      for(const [field,label] of [['person','name'],['phone','phone'],['file','receipt']]){
        $(field).disabled=!r.missing.includes(label);$(field).required=!$(field).disabled;
      }
      $('submit').scrollIntoView();
    });
    if(r.state==='approved'&&!r.alert)button(actions,'Prepare reply',async()=>{
      const d=await api({op:'draft',id:r.id});if(online)return desktop.show(d);alert('Check '+d.channel+' · '+d.route+' before sending.\n'+d.draft);
    });
    if(r.state==='incomplete'&&!r.flags.length&&!r.alert)button(actions,'Correct details',async()=>{
      const name=prompt('Correct customer name',r.names[0]||'');if(!name)return;
      const phone=prompt('Correct phone starting with 07 or 09',r.phones[0]||'');if(!phone)return;
      const note=prompt('Reason for correction');if(!note)return;
      const changed=await api({op:'correct',id:r.id,at:r.at,name,phone,note});await desktop?.result(changed);await refresh();
    });
    if(v.role!=='administrator')continue;
    if(v.enabled&&r.state==='review'&&r.hasProof&&!r.missing.length)button(actions,'Verify incoming payment',()=>openBank(r));
    if(['unsubmitted','checked','checking'].includes(r.state))button(actions,'Resume verification',async()=>{
      const resumed=await api({op:'resume',id:r.id});await desktop?.result(resumed);await refresh();
    });
    if(['review','incomplete','unsubmitted'].includes(r.state))button(actions,'Reject',()=>review('reject',r));
    if(r.alert&&['approved','rejected'].includes(r.state))button(actions,'Acknowledge',()=>review('acknowledge',r));
  }
  page=v.after;$('more').hidden=!page;
  $('stamp').textContent='Last refresh '+date(Date.now())+(browsing?' · Refresh latest to resume live updates.':'');
  $('support').hidden=true;$('work').hidden=false;
}
$('login').onsubmit=run(async()=>{
  saveName=$('rememberName').checked;
  try{
    const login=identifier($('email').value,tenantId,()=>localStorage);
    await signInWithEmailAndPassword(auth,login,$('password').value);
  }catch(e){
    if(e.code)throw Error('Staff sign-in failed. Check the email and password.');
    throw e;
  }finally{$('password').value='';}
});
$('logout').onclick=run(()=>signOut(auth));
$('gap').onsubmit=run(async()=>{
  await api({op:'gap',source:$('source').value,problem:$('problem').value,message:crypto.randomUUID()});
  await refresh();
});
$('submit').onreset=()=>{
  delete $('submit').dataset.attach;$('target').textContent='New submission';
  for(const k of ['person','phone','file']){$(k).disabled=false;$(k).required=true;}
  request=crypto.randomUUID();
};
$('submit').oninput=()=>request=crypto.randomUUID();
$('submit').onsubmit=run(async()=>{
  if(online&&$('submit').inert)return;
  if(online)$('submit').inert=true;
  try{
  const f=$('file').files[0];
  if(f&&f.size>(f.type==='application/pdf'?2097152:430080))throw Error('Maximum 420 KiB image or 2 MiB PDF.');
  const attach=JSON.parse($('submit').dataset.attach||'null');
  const message=request;
  const text=[$('person').disabled?'':'Name: '+$('person').value,$('phone').disabled?'':'Phone: '+$('phone').value].join('\n');
  const bytes=!f?'':await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=no;reader.readAsDataURL(f);});
  if(request!==message)return;
  const data=await api({op:attach?'complete':'manual',message,bytes,text,...(online?{platform:desktop.platform()}:{}),...attach});
  notice('Recorded · '+data.state);$('submit').reset();request=crypto.randomUUID();await desktop?.result(data);await refresh();
  }finally{if(online)$('submit').inert=false}
});
$('more').onclick=run(()=>refresh(page));
$('olderGaps').onclick=run(()=>refresh(null,gapPage));
$('lookup').onsubmit=run(()=>{search=$('find').value.trim();$('filter').value='all';return refresh()});
$('lookup').onreset=run(()=>{search='';$('find').value='';$('filter').value='attention';return refresh()});
$('refresh').onclick=run(()=>refresh());
$('filter').onchange=run(()=>{search='';$('find').value='';return refresh()});
$('close').onclick=clearProof;
$('acceptOffice').onclick=run(async()=>{
 if(!confirm('Separate sales approval received? Confirm actual CBE credits on the authorized receiving device, all four channels, imported sales and the end of manual selling. This starts REAL sales and automatic approval.'))return;
 const account=prompt('Full verified CBE receiving account'),holder=prompt('Exact account holder');
 const release=prompt('Private one-time release value from the authorized installer');
 const target=prompt('Type dan-mart-round-4 to start real sales');
 await api({op:'accept-installation',revision:Number($('acceptOffice').dataset.revision),account,holder:holder?.trim().toUpperCase(),release,confirmed:true,confirm:target});await refresh();
});
$('pauseOffice').onclick=run(async()=>{
 if(confirm('Pause sales immediately? Restart requires a separate reviewed release.')){await api({op:'pause-sales',confirm:'dan-mart-round-4'});await refresh()}
});
let lastLog;
async function logPage(op,after){
 const data=await api({op,after});$('log').replaceChildren();
 for(const [i,row] of data.rows.entries()){
   const d=document.createElement('p');d.textContent=row.filter(v=>v!==''&&v!=null).join(' · ');$('log').append(d);
   const credit=data.attachable?.[i];
   if(credit)button(d,'Attach bank FT',async()=>{
     const reference=prompt('Bank-issued incoming FT from the verified bank record for '+credit.id)?.trim().toUpperCase();
     if(!reference)return;
     const note=prompt('Explain the independent transaction link. Omit balances and account numbers.');
     if(!note||!confirm('I verified the original SMS and receiving bank record. Permanently link '+reference+' to '+credit.id+'?'))return;
     await api({op:'attach-ft',internalReference:credit.id,version:credit.version,reference,confirmed:true,note});
     await logPage(op,after);notice('Bank FT linked to the existing credit.');
   });
 }
 if(!data.rows.length)$('log').textContent='No records yet.';
 lastLog={op,after:data.after};$('nextLog').hidden=!data.after;
}
for(const op of ['ledger','activity'])$(op).onclick=run(()=>logPage(op));
$('nextLog').onclick=run(()=>logPage(lastLog.op,lastLog.after));
$('drawFinal').onclick=run(async()=>{
 const confirm=prompt('This saves the final winner once. Type '+(online||'dan-mart-round-4')+' to proceed.');
 if(confirm===(online||'dan-mart-round-4'))notice('Saved winning ticket '+(await api({op:'final-draw',confirm})).winner);
});
async function staff(p={op:'workstations'}){
  const v=await api(p);
  if(!v.stations)return staff();
  const box=$('assignments');box.replaceChildren();
  for(const s of v.stations){
    const row=document.createElement('fieldset'),label=document.createElement('legend');
    label.textContent=s.id.toUpperCase()+' · '+s.channel+' · '+(s.operator?'Active · '+s.operator:'Inactive');
    const name=document.createElement('input');name.placeholder='Assigned operator name';name.maxLength=80;
    name.value=s.operator;name.setAttribute('aria-label',s.id+' operator name');
    row.append(label,name);
    button(row,s.operator?'Replace workstation':'Create pairing code',async()=>{
      if(!name.value.trim())throw Error('Enter the operator name first.');
      if(s.operator&&!confirm('The current workstation stays active until the new one pairs. Deactivate first if lost. Continue?'))return;
      const v=await api({op:'issue-code',slot:s.id,name:name.value});
      const out=document.createElement('input');out.readOnly=true;out.size=34;out.value=v.code;out.onclick=()=>out.select();
      const wrap=document.createElement('div');wrap.append('One use · expires '+date(v.until)+' ',out);
      button(wrap,'Copy code',async()=>{out.select();await navigator.clipboard.writeText(out.value);notice('Copied. Use privately on '+s.id.toUpperCase()+'.')});
      row.replaceChildren(label,wrap);
      button(row,'Cancel code and deactivate',()=>deactivate());
      setTimeout(()=>{out.value='';wrap.textContent='Code expired. Refresh workstations.'},600000);
    });
    async function deactivate(){
      if(confirm('Cancel any code and block '+s.id.toUpperCase()+' now?'))await staff({op:'deactivate',slot:s.id});
    }
    if(s.operator||s.pending)button(row,'Deactivate',deactivate);
    if(s.pending)row.append(' Code pending until '+date(s.pending));
    box.append(row);
  }
}
$('staff').onclick=run(()=>staff());
$('revoke').onclick=run(()=>staff({op:'revoke-support'}));
$('grant').onsubmit=run(()=>staff({op:'grant-support',reason:$('grant').elements.reason.value,minutes:Number($('grant').elements.minutes.value)}));

$('diagnose').onclick=run(async()=>{
  const r=await api({op:'diagnostics'});$('support').hidden=false;
  $('health').textContent=r.health.map(x=>x.channel+' · '+(x.online&&Date.now()-x.at<120000?'connected':'check connection')).join(' | ')+' · until '+date(r.until);
  clearTimeout(expiry);expiry=setTimeout(()=>{$('health').textContent='Access expired';},Math.max(0,r.until-Date.now()));
});
$('emailCheck').onclick=run(async()=>{
  await sendEmailVerification(auth.currentUser);await signOut(auth);
  notice('Verification sent. Open the email, then sign in again.');
});
const previous=window.previousSales(api);
const desktop=online?(await import('./online-inbox.mjs')).init({online,operator,api,run,$,notice}):null;
if(operator){
 $('login').hidden=true;$('logout').hidden=true;$('find').placeholder='Name, phone or ticket';
 notice('Checking workstation…');$('notice').dataset.network='true';
 let busy=false;
 async function check(){
  if(busy||locked)return;
  busy=true;
  try{
   const s=await stationCall({op:'status'});
   if($('work').hidden||!browsing&&(revision!==s.revision||Date.now()-lastRefresh>60000)){
     await refresh();revision=s.revision;lastRefresh=Date.now();
   }
   if(!locked){$('pairing').hidden=true;$('sync').textContent='Connected · '+date(Date.now());if($('notice').dataset.network)notice('');delete $('notice').dataset.network}
  }catch(e){
    if(!locked){epoch++;hide();$('sync').textContent='Reconnecting';$('notice').dataset.network='true'}
    notice(e.message);
  }finally{busy=false}
 }
 $('pairing').onsubmit=run(async()=>{
   const code=$('pairCode').value.trim().toUpperCase();$('pairCode').value='';
   await stationCall({op:'pair',code});if(online)localStorage.setItem(online+'-station','1');locked=false;revision=null;notice('');$('pairing').hidden=true;await check();
 });
 window.addEventListener('online',check);
 window.addEventListener('pageshow',check);
 window.addEventListener('pagehide',()=>{epoch++;hide()});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void check()});
 setInterval(check,10000);await check();
}else{
if(!manager)await setPersistence(auth,browserSessionPersistence);
onAuthStateChanged(auth,user=>{
  epoch++;hide();$('logout').hidden=!user;$('login').hidden=!!user;notice(user?'':online?'Sign in as administrator or open the operator inbox.':'Administrator sign-in. Operators use the installed workstation shortcut.');
  if(manager&&!user){$('login').hidden=true;notice('Open Dan Mart Management from General Manager and choose Open Test.');return}
  if(!user){saveName=false;$('email').value='';}
  $('emailCheck').hidden=!user||user.emailVerified;
  if(user&&!user.emailVerified){notice('Verify your staff email before opening the inbox.');return;}
  if(user){$('support').hidden=!!online;void run(refresh)();poll=setInterval(()=>{if(!document.hidden&&!browsing)void run(refresh)();},30000);}
});

}
