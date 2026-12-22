'use strict';
const $=id=>document.getElementById(id);
const names={telegram:'Telegram Web K',whatsapp:'WhatsApp',imo:'imo',collector:'CBE Collector',manual:'Manual'};
addEventListener('hashchange',()=>{if(location.hash)location.reload();});
const launch=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
let token=sessionStorage.getItem('desk')||'',mode='',timer,version='',attach=null,working=false;
const show=t=>$('alert').textContent=t;
async function api(op,data={}){
 const res=await fetch('/api',{method:'POST',cache:'no-store',redirect:'error',credentials:'omit',
   headers:{'Content-Type':'application/json','X-Yoas-Session':token},body:JSON.stringify({op,mode,...data})});
 if(!res.ok)throw Error('Check the current workspace, form details and pairing. Run Start again if the session expired.');
 return res.json();
}
const el=(tag,text,cls)=>{const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x;};
const btn=(text,fn,disabled=false,cls='')=>{const b=el('button',text,cls);b.type='button';b.disabled=disabled;b.onclick=fn;return b;};
const clear=()=>{attach=null;$('entry').reset();$('target').textContent='New manual request';};
function draw(x){
 $('online').textContent='●  Worker online · '+(x.mode==='practice'?'Practice':'My test');
 if(mode!==x.mode){clear();$('receiver').reset();$('manual').open=false;}
 mode=x.mode;const sim=mode==='practice',active=x.channels.some(c=>c.enabled);
 for(const id of ['practice','personal']){
   $(id).className=id===mode?'active':'';$(id).disabled=active||x.counts.queued>0;
 }
 $('intro').textContent=(sim?'Practice · Isolated sample credits. Check.et is simulated for the manual card only.':
   'My test · '+(x.tail?'Private receiver ending '+x.tail:'No account configured')+' · Ledger only. Paid fallback is off.')+
    ' Stop all links before switching. No real tickets or messages.';
 $('setup').hidden=x.ready;$('manual').hidden=!x.ready;$('samples').hidden=!sim;
 $('location').textContent=x.readerPath;$('run').disabled=active||x.counts.queued>0;
 const previous=[...$('controls').children];
 const parts=x.channels.map((c,idx)=>{
   const a=el('div','','channel'),disabled=!x.ready||sim&&c.ch==='collector';
   const k=[mode,disabled,c.code,c.enabled,c.status].join('/');
   if(previous[idx]?.dataset.state===k){
     const old=previous[idx];old.querySelector('p').textContent=disabled?old.querySelector('p').textContent:c.status+
       (c.at?' · '+new Date(c.at).toLocaleTimeString():'')+(c.unread!=null?' · '+c.unread+' unread':'');
     return old;
   }
   a.dataset.state=k;
   const msg=disabled?(sim?'Use My test for your collector':'Configure your receiver first'):c.status;
   a.append(el('strong',names[c.ch]),el('p',msg+(c.at?' · '+new Date(c.at).toLocaleTimeString():'')+
     (c.unread!=null?' · '+c.unread+' unread':''),c.status==='Connected'?'good':''));
   if(c.code)a.append(el('code',c.code));
   const wrap=el('div','','actions');
   wrap.append(btn('Start',()=>change('start',{ch:c.ch}),c.enabled||disabled),
     btn('Stop',()=>change('stop',{ch:c.ch}),!c.enabled,'light'));a.append(wrap);return a;
 });
 parts.forEach((a,i)=>{if(!previous[i])$('controls').append(a);else if(previous[i]!==a)previous[i].replaceWith(a);});
 const v=JSON.stringify([x.orders,x.gaps,mode]);const cnt=x.counts;
 $('totals').textContent=cnt.credits+' credits · '+cnt.claims+' claims · '+cnt.tickets+' tickets · '+cnt.queued+' processing';
 if(v===version)return;version=v;
 $('rows').replaceChildren();
 if(!x.orders.length)$('rows').append(el('p','No orders yet. Pair an approved chat or use employee submission.'));
 for(const r of x.orders){
   const row=el('div','','order');
   row.append(el('strong',names[r.channel]+(r.route?' · '+r.route:'')),el('span',[r.name,r.phone].filter(Boolean).join(' · ')||'Awaiting details'),
      el('span',[r.state,r.notes,r.ticket?'TEST-'+r.ticket:'',r.method==='checket'?'Simulated Check.et':r.method==='sms'?'CBE ledger':''].filter(Boolean).join(' · '),
        r.state==='approved'&&!r.notes?'good':'hold'));
   const actions=el('div','','actions');
   if(r.state==='incomplete')actions.append(btn('Add details',()=>{clear();attach={id:r.id,at:r.at};
     $('target').textContent='Complete '+names[r.channel]+' · '+(r.route||r.id.slice(4,12))+' · '+r.notes;
     $('manual').open=true;$('manual').scrollIntoView();}));
   if(r.draft){
     if(r.open)actions.append(btn('Select for reader',()=>change('prepare',{id:r.id},'Open the test reader in the verified original chat and choose Show selected draft. Nothing was sent.')));
     const d=el('details','');d.append(el('summary','Draft'),el('pre',r.draft),
        el('small',r.open?'Verify the original recipient before use':'Preview only · verify the original conversation'));
     actions.append(d);
   }
   row.append(actions);$('rows').append(row);
 }
 $('gaps').replaceChildren(...x.gaps.map(g=>el('p',names[g.channel]+' · '+g.problem+
   (g.position?' · last seen at row '+g.position+' · '+g.count+' unread':'')+' · '+new Date(g.at).toLocaleString())));
 if(!x.gaps.length)$('gaps').textContent='No alerts recorded. Closed tabs and hidden conversations can still be missed.';
}
async function change(op,payload={},notice=''){
 if(working)return;working=true;
 try{const data=await api(op,payload);
   if(data.closing){clearInterval(timer);$('online').textContent='Stopped';location.replace('about:blank');return;}
   draw(data);show(notice);return true;
 }catch(e){show(e.message);}finally{working=false;}
}
async function refresh(){
 if(working)return;
 try{const x=await api('state');if(!working)draw(x);}
 catch{ $('online').textContent='Worker unavailable · reopen Start';$('controls').replaceChildren(); }
}
for(const id of ['practice','personal'])$(id).onclick=()=>change('switch',{target:id});
$('quit').onclick=()=>change('shutdown');
$('run').onclick=()=>change('rehearse',{},'Sample orders queued. Replaying them cannot create extra tickets.');
$('receiver').onsubmit=async e=>{
 e.preventDefault();const f=new FormData(e.target);
 if(await change('configure',{number:f.get('number'),again:f.get('again'),holder:f.get('holder').trim(),confirm:f.has('confirm')}))e.target.reset();
};
$('cancel').onclick=clear;
$('entry').onsubmit=async e=>{
 e.preventDefault();const f=new FormData(e.target),file=f.get('image');
 if(file.size>430080)return show('Receipt is over 420 KiB. Use a smaller fictional test image.');
 const text=[f.get('name').trim()?'Name: '+f.get('name').trim():'',f.get('phone').trim()].filter(Boolean).join(', ');
 const bytes=file.size?await new Promise(ok=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.readAsDataURL(file);}):'';
 if(await change('manual',{text,bytes,...attach},'Queued locally. Check the order and any review alerts.'))clear();
};
for(const ch of ['telegram','whatsapp','imo','manual'])$('cards').append(btn(names[ch]+' PNG',async()=>{
 const {bytes}=await api('file',{ch}),a=document.createElement('a');
 a.download='YOAS-TEST-'+ch+'.png';a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:'image/png'}));a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),2000);
},false,'light'));
(async()=>{
 if(launch){token=(await api('open',{ticket:launch})).session;sessionStorage.setItem('desk',token);}
 await refresh();timer=setInterval(refresh,2200);
})().catch(()=>show('Use the installed Start shortcut for a fresh private session.'));
