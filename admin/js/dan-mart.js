import {tenantId} from './firebase-admin-browser.js';
import {getApp,initializeApp} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,signOut,getMultiFactorResolver,
  TotpMultiFactorGenerator,browserSessionPersistence,setPersistence} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
const auth=getAuth(initializeApp(getApp().options,'dm4-staff-'+tenantId));
if(tenantId)auth.tenantId=tenantId;
const $=id=>document.getElementById(id),notice=s=>$('notice').textContent=s;
let epoch=0,page=null,resolver,proofUrl,request=crypto.randomUUID(),poll;
const date=t=>t?new Date(t).toLocaleString():'no signal';
function clearProof(){
  $('proof').close();$('viewer').replaceChildren();
  if(proofUrl)URL.revokeObjectURL(proofUrl);
}
function hide(){
  $('work').hidden=true;clearProof();clearInterval(poll);
  for(const name of ['rows','gaps','sources'])$(name).replaceChildren();
  $('submit').reset();$('factor').reset();$('factor').hidden=true;page=null;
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
    if([401,403,423].includes(r.status))hide();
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
let gapPage=null,browsing=false;
async function refresh(after,gapAfter){
  const n=epoch,v=await api({op:'list',filter:$('filter').value,after,gapAfter});
  if(epoch!==n)return;
  browsing=!!(after||gapAfter);
  $('mode').textContent=v.role+' · '+(v.enabled?'Configured · server verifies every request':'Inactive');
  $('submitButton').disabled=!v.enabled;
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
      [r.reference,r.amount==null?'':r.amount/100+' ETB',r.method].filter(Boolean).join(' · '),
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
    if(v.role!=='administrator')continue;
    if(['unsubmitted','checked','checking'].includes(r.state))button(actions,'Resume verification',async()=>{
      await api({op:'resume',id:r.id});await refresh();
    });
    if(['review','incomplete','unsubmitted'].includes(r.state))button(actions,'Reject',()=>review('reject',r));
    if(r.alert&&['approved','rejected'].includes(r.state))button(actions,'Acknowledge',()=>review('acknowledge',r));
  }
  page=v.after;$('more').hidden=!page;
  $('stamp').textContent='Last refresh '+date(Date.now())+(browsing?' · Refresh latest to resume live updates.':'');
  $('work').hidden=false;
}
$('login').onsubmit=run(async()=>{
  try{await signInWithEmailAndPassword(auth,$('email').value,$('password').value);}
  catch(e){
    if(e.code!=='auth/multi-factor-auth-required')throw Error('Staff sign-in failed.');
    resolver=getMultiFactorResolver(auth,e);$('factor').hidden=false;notice('Use your authenticator.');
  }finally{$('password').value='';}
});
$('factor').onsubmit=run(async()=>{
  const hint=resolver.hints.find(h=>h.factorId==='totp');
  if(!hint)throw Error('Authenticator enrollment is required.');
  await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid,$('otp').value));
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
$('refresh').onclick=$('filter').onchange=run(()=>refresh());
$('close').onclick=clearProof;
await setPersistence(auth,browserSessionPersistence);
onAuthStateChanged(auth,user=>{
  epoch++;hide();$('logout').hidden=!user;$('login').hidden=!!user;notice(user?'':'Sign in with your assigned staff account.');
  if(user){void run(refresh)();poll=setInterval(()=>{if(!document.hidden&&!browsing)void run(refresh)();},30000);}
});
