'use strict';
const {key,insist}=require('./policy.cjs');
function normal(raw){
 const s=String(raw||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
 const n=s.replace(/[()\s-]/g,'').replace(/^(?:\+?251|00251)/,'0');
 return /^0[79]\d{8}$/.test(n)?n:s;
}
function lookup(value,scope){
 const text=normal(value);
 insist(typeof value==='string'&&text.length>=2&&text.length<=180,'enter_search_term',400);
 return key('lookup',scope||'*',text);
}
function terms(row){
 const names=(row.names||[]).map(normal);
 const parts=[...names,...names.flatMap(s=>s.split(' ')),...(row.phones||[]),
   row.reference,row.senderReference,row.receiverReference,row.internalReference,row.ticket].map(normal).filter(s=>s.length>=2&&s.length<=180);
 const scopes=row.channel?[null,row.channel]:[null];
 return [...new Set(parts.flatMap(v=>scopes.map(s=>lookup(v,s))))];
}
module.exports={lookup,terms};
