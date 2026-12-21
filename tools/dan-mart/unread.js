// Installed inside an authorized reader binding. Only identifiers and badge
// counts cross the boundary. No labels, previews or sidebar photos.
function watchRows({wa,channel,send,encode}){
  const weak=new WeakMap(),open=new Map();
  const rows=wa?'#pane-side [role="row"],#pane-side [role="listitem"]':'.session-list__item';
  const badges=wa?'[aria-label*="unread message" i],[data-icon="unread-count"]':
    '.unread-count,.session-list__item__unread,[class*="unread-count"],[class*="unread-badge"]';
  const visible=e=>e?.isConnected&&e.getClientRects().length;
  let priorCount=-1;
  return async function inspect(){
    const seen=new Set();
    const found=[...document.querySelectorAll(rows)].filter(e=>visible(e)&&!e.querySelector(rows));
    for(const [position,el] of found.entries()){
      const badge=[...el.querySelectorAll(badges)].find(visible);
      if(!badge)continue;
      const raw=el.getAttribute('data-chat-id')||el.getAttribute('data-id')||'';
      const stable=wa?/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(raw):
        el.getAttribute('data-chat-type')==='direct'&&/^[\w-]{1,128}$/.test(raw);
      if(!weak.has(el))weak.set(el,crypto.randomUUID());
      const route=await encode(channel+'|'+(stable?raw:weak.get(el)));
      if(seen.has(route)||!visible(badge))continue;
      seen.add(route);
      const digits=(badge.getAttribute('aria-label')||badge.textContent||'').trim().match(/^\d{1,4}/);
      const count=digits?Math.max(1,Number(digits[0])):1;
      let entry=open.get(route);
      if(!entry){
        entry={message:crypto.randomUUID(),count:0,route,stable};
        open.set(route,entry);
      }
      if(entry.count===count)continue;
      const result=await send('unread',{route,stable,position:position+1,count,message:entry.message});
      if(result?.state==='queued')entry.count=count;
      else break;
    }
    // Vanishing rows may have scrolled out of the virtualized list. Keep
    // server alerts open until staff explicitly reconcile the conversation.
    for(const [route,entry] of open){
      if(!seen.has(route)){
        entry.gone=(entry.gone||0)+1;
        if(entry.gone>2)open.delete(route);
      }else entry.gone=0;
    }
    if(priorCount!==seen.size){
      priorCount=seen.size;
      await send('pulse',{visibleUnread:priorCount});
    }
  };
}
