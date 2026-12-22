'use strict';
// Private, explicitly authorized, open Telegram Web K chat only. Do not
// attach to a channel, group, history, bot token or existing webhook.
(()=>{
 if(globalThis.yoasPersonal||top!==window||location.origin!=='https://web.telegram.org')return;
 const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),
   b=>b.toString(16).padStart(2,'0')).join('');
 let timer,active,note='Stopped',busy=false;
 function selected(){
   if(location.pathname!=='/k/')return;
   let id=location.hash.match(/^#([1-9]\d{2,16})$/)?.[1];
   const panes=[...document.querySelectorAll('.bubbles')].filter(p=>p.getClientRects().length);
   if(panes.length!==1)return;
   const pane=panes[0];
   // Web K rewrites direct links to #@username. Never route by the
   // username or a display label. Require the native numeric direct link,
   // the active person's two header markers and the same peer on history.
   if(!id){
     if(!/^#@[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(location.hash))return;
     const visible=e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;
     const links=[...document.querySelectorAll('.chatlist a.active[data-peer-id]')].filter(visible);
     const chat=pane.closest('.chat.active');
     if(!chat||links.length!==1)return;
     id=links[0].dataset.peerId;
     if(!/^[1-9]\d{2,16}$/.test(id)||links[0].getAttribute('href')!=='#'+id)return;
     for(const marker of ['.peer-title','.person-avatar']){
       const nodes=[...chat.querySelectorAll('.topbar .chat-info '+marker+'[data-peer-id]')].filter(visible);
       if(nodes.length!==1||nodes[0].dataset.peerId!==id)return;
     }
   }
   const peers=[...pane.querySelectorAll('.bubble[data-peer-id]')];
   if(!peers.length||peers.some(b=>b.dataset.peerId!==id))return;
   return {pane,id,address:location.href};
 }
 function stop(text='Stopped'){
   clearInterval(timer);active?.send('stop').catch(()=>{});active=null;note=text;return text;
 }
 async function bind(channel,_,code){
   if(active)return 'Stop first';
   const first=selected();
   if(!first||channel!=='telegram')return 'Open a verified direct Web K chat with visible history and a matching selected chat.';
   const meta={alias:'T-TEST',channel,instance:crypto.randomUUID(),binding:crypto.randomUUID()};
   const route=await hash(channel+'|'+first.id);
   const send=(op,data={})=>chrome.runtime.sendMessage({...meta,op,route,online:navigator.onLine,...data});
   const rows=()=>[...first.pane.querySelectorAll('.bubble[data-mid]')].slice(-80);
   const seen=new Set(rows().map(x=>x.dataset.mid)),waiting=new Map(),start=Date.now();
   if(!(await send('bind',{code}))?.paired)return 'Pairing refused';
   const valid=()=>{const cur=selected();return active?.send===send&&cur?.pane===first.pane&&cur.id===first.id&&cur.address===first.address;};
   active={send,valid};
   timer=setInterval(async()=>{
     if(busy)return;busy=true;
     try{
       if(!valid())return stop('Chat changed. Pair again.');
       const focus=await send('focus');
       if(focus.stop)return stop('Pair again');
       if(focus.retry){note='Retrying';return;}
       note='Paired · '+route.slice(0,10);
       for(const b of rows()){
         if(!valid())return;
         const id=b.dataset.mid;
         if(!/^[1-9]\d*$/.test(id)||seen.has(id)||b.dataset.peerId!==first.id||
            !b.matches('.is-in')||b.matches('.is-out,.is-service,.is-sending')||b.querySelector('.reply,.forwarded'))continue;
         const sentMs=Number(b.dataset.timestamp)*1000;
         if(!sentMs||sentMs<Math.floor(start/1000)*1000||sentMs>Date.now()+15000)continue;
         const body=b.querySelector('.message')?.cloneNode(true);
         body?.querySelectorAll('.time,.reply,.reactions,.attachment,.document').forEach(e=>e.remove());
         const text=(body?.textContent||'').trim();
         if(text.length>320||text.includes('No payment processed'))continue;
         const part={text,sentMs,stable:true,id:await hash(route+'|'+id)};
         const img=b.querySelector('img.media-photo,.attachment img');
         if(img||b.querySelector('.attachment')){
           if(!waiting.has(id))waiting.set(id,Date.now());
           const src=img?.currentSrc||img?.src||'';
           if(img?.naturalWidth>=300&&(src.startsWith('blob:'+location.origin+'/')||/^data:image\/(jpeg|webp|png);base64,/.test(src))){
             const blob=await fetch(src,{credentials:'omit',redirect:'error'}).then(r=>r.blob()).catch(()=>null);
             if(blob?.size&&blob.size<=430080)part.bytes=await new Promise(ok=>{
               const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.onerror=()=>ok('');f.readAsDataURL(blob);
             });
           }
           if(!part.bytes){if(Date.now()-waiting.get(id)<15000)continue;part.error=true;}
         }else if(!text)continue;
         if(!valid()||!b.isConnected||!first.pane.contains(b)||b.dataset.mid!==id||
            b.dataset.peerId!==first.id||!b.matches('.is-in')||b.matches('.is-out,.is-service,.is-sending')||
            b.querySelector('.reply,.forwarded'))return;
         const result=await send('event',{part});
         if(result.stop)return stop('Pair again');if(result.retry)return;
         if(result.state==='queued')seen.add(id);
       }
     }catch{note='Check worker';}finally{busy=false;}
   },1400);
   return note='Starting';
 }
 globalThis.yoasPersonal={bind,stop,status:()=>note,async draft(){
   const a=active;if(!a?.valid())return 'Verify the original chat';
   const result=await a.send('draft');
   return a.valid()&&result.draft||'No matching draft selected';
 }};
 addEventListener('pagehide',()=>stop(),{once:true});
})();
