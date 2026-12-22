// Injected only into the top frame of the exact, enrolled conversation.
globalThis.yoasStart = async function(tail,session,route,checkpoint) {
  if(top!==self || !CBE.route.test(route) || location.origin!=='https://messages.google.com' || location.pathname!==route) return false;
  if(globalThis.yoasActive===session) {globalThis.yoasWake?.();return true;}
  globalThis.yoasCbeStop?.();
  let busy=false,again=false,first=true,dead=false,timer,pulse,last='',backfill=0,scroller=null;
  const cleanups=[];
  function listen(target,name,fn) {
    target.addEventListener(name,fn);
    cleanups.push(()=>target.removeEventListener(name,fn));
  }
  const locked=()=>location.origin==='https://messages.google.com' && location.pathname===route &&
    document.querySelectorAll('main mw-conversation-header mws-header h2').length===1 &&
    document.querySelector('main mw-conversation-header mws-header h2')?.innerText.trim()==='CBE';
  function stop() {
    dead=true; observer.disconnect();clearTimeout(timer);clearInterval(pulse);
    cleanups.forEach(f=>f());globalThis.yoasActive=null;globalThis.yoasWake=null;
  }
  function leave() {
    stop();chrome.runtime.sendMessage({kind:'pause',session}).catch(()=>{});
  }
  function schedule() {
    if(!timer && !dead) timer=setTimeout(()=>{timer=null;scan(false);},280);
  }
  function pane(node) {
    for(let el=node?.parentElement;el&&el!==document.body;el=el.parentElement){
      if(el.scrollHeight>el.clientHeight+20 && /scroll|auto/.test(getComputedStyle(el).overflowY)) return el;
      if(el.tagName==='MAIN')break;
    }
  }
  async function scan(force) {
    if(dead)return;
    if(busy){again=true;return;}
    busy=true;
    try {
      if(!locked()){leave();return;}
      const main=document.querySelector('main mw-conversation-container')||document.querySelector('main'),found=[];
      let skipped=0,topNode;
      for(const part of main.querySelectorAll('mws-text-message-part')) {
        if(part.closest('nav,mws-conversation-list-item,[data-is-outgoing="true"],.outgoing,.sent-message,[is-outgoing="true"],mws-quoted-message') || !part.getClientRects().length) continue;
        let s=part.innerText,originalSms=s;
        if(!CBE.creditMarker.test(CBE.clean(s)))continue;
        // Some Messages builds place the URL in a sibling message part.
        const bubble=part.closest('mws-message-wrapper,mws-message');
        const chunks=bubble?[...bubble.querySelectorAll('mws-text-message-part')].filter(el=>el.getClientRects().length):[part];
        if(chunks.length>1 && chunks[0]===part && chunks.slice(1).every(el=>!el.closest('mws-quoted-message') && !CBE.creditMarker.test(CBE.clean(el.innerText)))) {
          s=chunks.map(el=>el.innerText).join(' ');originalSms=chunks.map(el=>el.innerText).join('\n');
        }
        const links=[...new Set(chunks.flatMap(el=>[...el.querySelectorAll('a[href]')].map(a=>a.getAttribute('href'))).filter(h=>CBE.link(h,tail)))];
        const r=links.length<=1 && CBE.parse(s,tail,links[0]);
        if(!r){skipped++;continue;}
        topNode??=part;
        const native=bubble?.getAttribute('data-message-id')||bubble?.getAttribute('message-id')||'';
        found.push({row:r,sms:originalSms,native:/^[A-Za-z0-9_=-]{1,128}$/.test(native)?native:''});
      }
      const rows=await Promise.all(found.map(async({row:r,sms,native})=>{
        const v=await CBE.row(r,tail);
        if(native){
          v.nativeKey=await CBE.digest(tail+'|message|'+native);
        }
        return {...v,originalSms:sms};
      }));
      if(dead||!locked())return;
      const warning=[...document.querySelectorAll('mws-disconnect-banner,mws-connection-banner,main [role=alert],main [role=status],mat-snack-bar-container')].some(el=>
        el.getClientRects().length && /trying to connect|not connected|can.t connect|connect(?:ion)? lost|offline|disconnected|pair your phone|reconnecting|phone is off/i.test(el.innerText));
      const online=navigator.onLine&&!warning;
      const overlap=!checkpoint||rows.some(r=>r.key===checkpoint || r.oldKeys.includes(checkpoint));
      const fp=JSON.stringify([rows,skipped,online,overlap]);
      if(force||fp!==last) {
        const res=await chrome.runtime.sendMessage({kind:'batch',session,rows,skipped,online,first,overlap,backfill});
        if(!res?.ok) {stop();return;}
        last=fp; first=false;
        checkpoint=res.checkpoint||'';
        if(!online)backfill=0;
      }
      // Backfill only this chat and only from a view parked near the end.
      if(!locked()||dead||!online)return;
      if(checkpoint && backfill<4 && topNode) {
        const el=pane(topNode);
        if(el && (scroller===el || !scroller && el.scrollHeight-el.scrollTop-el.clientHeight<120)) {
          scroller=el;backfill++;el.scrollTop=0;
          setTimeout(()=>scan(true),1800);
        }
      } else if(scroller) {
        scroller.scrollTop=scroller.scrollHeight;scroller=null;
        if(!checkpoint)backfill=0;
      }
    } catch {stop();} finally {busy=false;if(again&&!dead){again=false;schedule();}}
  }
  const observer=new MutationObserver(()=>{if(!locked())leave();else schedule();});
  if(!locked())return false;
  globalThis.yoasCbeStop=stop;globalThis.yoasActive=session;
  globalThis.yoasWake=()=>scan(true);
  observer.observe(document.querySelector('main'),{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['href']});
  listen(window,'online',globalThis.yoasWake);listen(window,'offline',globalThis.yoasWake);
  listen(window,'pageshow',globalThis.yoasWake);listen(window,'pagehide',leave);
  listen(document,'visibilitychange',globalThis.yoasWake);
  pulse=setInterval(globalThis.yoasWake,15000);
  await scan(true);
  return !dead;
};
