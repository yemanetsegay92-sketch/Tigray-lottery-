import {identifier,remember} from './dm4-login.mjs';
import './previous.js';
import {getFirestore,doc,onSnapshot} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import '../../firebase.js';
import {getApp,initializeApp} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getAuth,onAuthStateChanged,sendEmailVerification,signInWithEmailAndPassword,signOut,
  browserSessionPersistence,setPersistence} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
const policy=await fetch('/api/admin/approvals?dm4Auth=1',{cache:'no-store'}).then(r=>r.json());
const tenantId=policy.tenantId;
if(!policy.ok||!tenantId||!/^[a-zA-Z0-9-]{1,128}$/.test(tenantId)){
 document.getElementById('notice').textContent='Staff login temporarily unavailable.';
 document.getElementById('login').hidden=true;
 throw Error('Staff login unavailable');
}
const auth=getAuth(initializeApp(getApp().options,'dm4-staff-'+tenantId));
if(tenantId)auth.tenantId=tenantId;
const $=id=>document.getElementById(id),notice=s=>$('notice').textContent=s;
let unsubscribe,subscribed,debounce,expiry,sequence=0;
let epoch=0,page=null,proofUrl,request=crypto.randomUUID(),poll;
const date=t=>t?new Date(t).toLocaleString():'no signal';
function clearProof(){
  $('proof').close();$('viewer').replaceChildren();
  if(proofUrl)URL.revokeObjectURL(proofUrl);
}
function hide(){
  unsubscribe?.();subscribed=null;clearTimeout(debounce);clearTimeout(expiry);sequence++;
  $('log').replaceChildren();$('health').textContent='';$('support').hidden=true;$('assignments').replaceChildren();$('management').hidden=true;
  $('work').hidden=true;previous.reset();clearProof();clearInterval(poll);
  for(const name of ['rows','gaps','sources'])$(name).replaceChildren();
  $('createEmployee').reset();$('submit').reset();search='';$('find').value='';page=null;
}
async function api(payload){
  const user=auth.currentUser,n=epoch;
  if(!user)throw Error('Sign in again.');
  const token=await user.getIdToken();
  const r=await fetch('/api/admin/approvals',{method:'POST',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({action:'dan-mart',lotteryId:'dan-mart-round-4',payload})});
  if(epoch!==n||user!==auth.currentUser)throw Error('Session changed.');
  const data=await r.json();
  if(!r.ok||!data.ok){
    if([401,403,423].includes(r.status)){hide();$('support').hidden=!auth.currentUser;}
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

  $('management').hidden=v.role!=='administrator';
  for(const option of $('source').options)option.disabled=v.scope!=='admin'&&option.value!==v.scope;
  if(v.scope!=='admin')$('source').value=v.scope;
  if(subscribed!==v.scope){
    unsubscribe?.();subscribed=v.scope;
    unsubscribe=onSnapshot(doc(getFirestore(auth.app),'dm4Signals',v.scope),{includeMetadataChanges:true},snap=>{
      $('sync').textContent=snap.metadata.fromCache?'Reconnecting · check before entry':'Live sync · '+v.scope;
      clearTimeout(debounce);
      debounce=setTimeout(()=>{if(!browsing&&!document.hidden)void run(refresh)();},400);
    },()=>{$('sync').textContent='Live updates unavailable · periodic refresh only';});
  }
  browsing=!!(after||gapAfter);
  $('mode').textContent=(v.scope==='admin'?'Administrator':v.scope+' operator')+' · '+(v.enabled?'Configured · server verifies every request':'Inactive');
  $('submitButton').disabled=!v.enabled;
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
      [r.reference?'Sender '+r.reference:'',r.receiverReference?'CBE '+r.receiverReference:'',r.amount==null?'':r.amount/100+' ETB',r.method].filter(Boolean).join(' · '),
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
      const d=await api({op:'draft',id:r.id});alert('Check '+d.channel+' · '+d.route+' before sending.\n'+d.draft);
    });
    if(r.state==='incomplete'&&!r.flags.length&&!r.alert)button(actions,'Correct details',async()=>{
      const name=prompt('Correct customer name',r.names[0]||'');if(!name)return;
      const phone=prompt('Correct phone starting with 07 or 09',r.phones[0]||'');if(!phone)return;
      const note=prompt('Reason for correction');if(!note)return;
      await api({op:'correct',id:r.id,at:r.at,name,phone,note});await refresh();
    });
    if(v.role!=='administrator')continue;
    if(['unsubmitted','checked','checking'].includes(r.state))button(actions,'Resume verification',async()=>{
      await api({op:'resume',id:r.id});await refresh();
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
  const f=$('file').files[0];
  if(f&&f.size>(f.type==='application/pdf'?2097152:430080))throw Error('Maximum 420 KiB image or 2 MiB PDF.');
  const attach=JSON.parse($('submit').dataset.attach||'null');
  const message=request;
  const text=[$('person').disabled?'':'Name: '+$('person').value,$('phone').disabled?'':'Phone: '+$('phone').value].join('\n');
  const bytes=!f?'':await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=no;reader.readAsDataURL(f);});
  if(request!==message)return;
  const data=await api({op:attach?'complete':'manual',message,bytes,text,...attach});
  notice('Recorded · '+data.state);$('submit').reset();request=crypto.randomUUID();await refresh();
});
$('more').onclick=run(()=>refresh(page));
$('olderGaps').onclick=run(()=>refresh(null,gapPage));
$('lookup').onsubmit=run(()=>{search=$('find').value.trim();$('filter').value='all';return refresh()});
$('lookup').onreset=run(()=>{search='';$('find').value='';$('filter').value='attention';return refresh()});
$('refresh').onclick=run(()=>refresh());
$('filter').onchange=run(()=>{search='';$('find').value='';return refresh()});
$('close').onclick=clearProof;
let lastLog;
async function logPage(op,after){
 const data=await api({op,after});$('log').replaceChildren();
 for(const row of data.rows){const d=document.createElement('p');d.textContent=row.join(' · ');$('log').append(d);}
 if(!data.rows.length)$('log').textContent='No records yet.';
 lastLog={op,after:data.after};$('nextLog').hidden=!data.after;
}
for(const op of ['ledger','activity'])$(op).onclick=run(()=>logPage(op));
$('nextLog').onclick=run(()=>logPage(lastLog.op,lastLog.after));
$('drawFinal').onclick=run(async()=>{
 const confirm=prompt('This saves the final winner once. Type dan-mart-round-4 to proceed.');
 if(confirm==='dan-mart-round-4')notice('Saved winning ticket '+(await api({op:'final-draw',confirm})).winner);
});
async function staff(p={op:'staff'}){
  const v=await api(p);
  if(!v.people)return staff();
  const box=$('assignments');box.replaceChildren();
  if(!Object.keys(v.assignments).length)box.textContent='No employees yet. Create the first operator below.';
  for(const [uid,ch] of Object.entries(v.assignments)){
    const person=v.people[uid],row=document.createElement('fieldset');
    const label=document.createElement('legend');
    label.textContent=[person.name,ch,person.disabled?'Disabled':person.verified?'Active':'Email verification pending'].join(' · ');
    row.append(label);
    const field=(type,value,title)=>{
      const el=document.createElement('input');el.type=type;el.value=value;el.placeholder=title;
      el.setAttribute('aria-label',title);el.autocomplete=type==='password'?'new-password':'off';
      row.append(el);return el;
    };
    const name=field('text',person.name,'Employee name'),email=field('email',person.email,'Employee email');
    const role=$('createEmployee').elements.channel.cloneNode(true);role.value=ch;role.setAttribute('aria-label','Assigned channel');row.append(role);
    const pw=field('password','','New password for reset or email change');
    const take=()=>{const password=pw.value;pw.value='';if(password.length<16)throw Error('Use at least 16 characters.');return password};
    button(row,'Save changes',async()=>{
      const changed=email.value.trim().toLowerCase()!==person.email.toLowerCase();
      if(confirm('Update '+person.email+' and end current sessions?'))await staff({op:'edit-employee',uid,name:name.value,email:email.value,channel:role.value,...(changed?{password:take()}:{})});
    });
    button(row,'Reset password',async()=>{
      if(confirm('Reset the password and revoke sessions for '+person.email+'?'))await staff({op:'reset-password',uid,password:take()});
    });
    button(row,person.disabled?'Reactivate':'Disable',async()=>{
      if(confirm((person.disabled?'Reactivate ':'Disable ')+person.email+'?'))await staff({op:'employee-login',uid,enable:person.disabled});
    });
    const history=document.createElement('div');let after;
    button(row,'Activity history',()=>show(null));
    const more=document.createElement('button');more.textContent='Older activity';more.hidden=true;
    more.onclick=run(()=>show(after));
    async function show(cursor){
      const r=await api({op:'employee-history',uid,after:cursor});history.replaceChildren();
      for(const item of r.rows){const line=document.createElement('p');line.textContent=item.join(' · ');history.append(line)}
      after=r.after;more.hidden=!after;
    }
    row.append(history,more);box.append(row);
  }
  $('expiry').textContent=!v.support?'No support account configured':v.until>Date.now()?'Diagnostics end '+date(v.until):'Support locked';
}
$('staff').onclick=run(()=>staff());
$('revoke').onclick=run(()=>staff({op:'revoke-support'}));
$('grant').onsubmit=run(()=>staff({op:'grant-support',reason:$('grant').elements.reason.value,minutes:Number($('grant').elements.minutes.value)}));
$('createEmployee').onsubmit=run(async()=>{const f=$('createEmployee'),values=Object.fromEntries(new FormData(f));f.elements.password.value='';await staff({op:'create-employee',...values});f.reset();});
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
await setPersistence(auth,browserSessionPersistence);
onAuthStateChanged(auth,user=>{
  epoch++;hide();$('logout').hidden=!user;$('login').hidden=!!user;notice(user?'':'Sign in with your assigned staff account.');
  if(!user){saveName=false;$('email').value='';}
  $('emailCheck').hidden=!user||user.emailVerified;
  if(user&&!user.emailVerified){notice('Verify your staff email before opening the inbox.');return;}
  if(user){$('support').hidden=false;void run(refresh)();poll=setInterval(()=>{if(!document.hidden&&!browsing)void run(refresh)();},30000);}
});
