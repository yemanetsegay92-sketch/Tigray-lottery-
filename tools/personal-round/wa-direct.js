// New WhatsApp Web rows expose an opaque message ID. Restrict this path
// to an unsaved international number independently shown by the header,
// composer and the sender of the specific message. Never use a display name.
function waNumber(value){
 const raw=norm(value);
 if(!/^\+[1-9][0-9 ()\u00a0\u202f-]{7,30}$/.test(raw))return '';
 const digits=raw.replace(/\D/g,'');
 return /^[1-9]\d{7,14}$/.test(digits)?digits:'';
}
function directNumber(pane,label){
 const recipient=waNumber(label.replace(/^Type a message to /,''));
 if(!recipient)return null;
 const header=one(pane,'header');
 if(!header?.getClientRects().length)return false;
 const top=norm(header.innerText).split(/\r?\n/)[0];
 if(waNumber(top)!==recipient)return false;
 const titles=[...header.querySelectorAll('[title]')].map(e=>waNumber(e.title)).filter(Boolean);
 if(titles.some(n=>n!==recipient))return false;
 return 'direct-number/'+recipient;
}
function waInbound(row,bubble,photo,native,stable){
 if(!stable.startsWith('direct-number/'))return !!native&&native.startsWith('false_'+stable+'_');
 const number=stable.slice('direct-number/'.length);
 const container=one(row,'[data-id]');
 if(!container||!container.contains(bubble)||!native||!/^[a-f0-9]{32}$/i.test(native)||
   container.getAttribute('data-id')!==native||container.getAttribute('data-testid')!=='conv-msg-'+native||
   row.querySelector('[data-icon^="msg-"],[aria-label="You:"],[data-testid*="outgoing"],.message-out,.quoted-message,[data-testid*="quoted"]'))return false;
 if(photo&&!container.contains(photo))return false;
 const authors=[];
 for(const el of row.querySelectorAll('[data-pre-plain-text]')){
   const meta=norm(el.getAttribute('data-pre-plain-text'));
   const sender=meta.match(/^\[[^\]]+\]\s*(\+[\d ()\u00a0\u202f-]+):$/);
   if(!sender||!container.contains(el))return false;
   authors.push(waNumber(sender[1]));
 }
 for(const el of row.querySelectorAll('[aria-label]')){
   const aria=norm(el.getAttribute('aria-label'));
   if(/^\+.+:$/.test(aria))authors.push(waNumber(aria.slice(0,-1)));
 }
 return authors.length>0&&authors.every(author=>author===number);
}
