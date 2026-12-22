const $=id=>document.getElementById(id), rehearsal=!!globalThis.demo;
$('app').innerHTML=`
  <header><div class="brand"><span class="logo">Y</span> YOAS <span class="slash">/</span> Payment collector <small>v0.3.5</small></div>
    <span class="flag">${rehearsal?'OFFLINE DEMO · FICTIONAL DATA':'PC1 · ORIGINAL SMS LOCAL'}</span></header>
  <div class="intro"><div><h1>Incoming CBE credits</h1><p id="account"></p></div>
  <button class="light" id="backup">Export private JSON ↓</button></div>
  <div class="monitor"><div><i id="dot"></i><b id="connection" role="status"></b><p id="scan"></p></div><div><b id="sync"></b><p id="lastSync"></p></div></div>
  <div class="stats"><div><small>Recorded amount · ETB</small><strong id="total"></strong></div><div><small>Unique credits</small><strong id="count"></strong></div><div><small>FT recorded</small><strong id="ftCount"></strong></div><div><small>Pending receipts</small><strong id="pending"></strong></div></div>
  ${rehearsal?`<section class="scenario"><div class="actions"><b>Try a power cut</b><button id="link"></button><button id="add">Receive 20 ETB</button><button id="restart">Restart & replay</button><button id="match">Match sample receipt</button><button id="reset">Reset demo</button></div><p id="notice" role="status"></p></section>`:''}
  <section class="list"><div class="actions"><h2>Credit ledger</h2><span id="matches"></span></div>
  <div class="filters"><label>Exact ETB amount<input id="amount" inputmode="decimal" placeholder="Any amount"></label>
  <label>Bank FT or YOAS ID<input id="ref" placeholder="Search FT or YOAS"></label>
  <label>Sending bank<select id="bank"><option value="">All categories</option><option>CBE</option><option>Other Bank</option><option>International</option><option>Unknown</option></select></label>
  <label>Receipt status<select id="mode"><option value="">All records</option><option value="pending">Pending</option><option value="read">Receipt read</option><option value="missing">FT missing</option><option value="conflict">Conflict</option></select></label>
  <button class="light" id="clear">Clear</button></div>
  <p id="comparison" role="status" hidden></p>
  <div class="scroll"><table><thead><tr><th>Transaction time</th><th>Sender / suffix</th><th>Sending bank</th><th>Amount · ETB</th><th>FT reference</th><th>Receipt</th></tr></thead><tbody id="rows"></tbody></table></div>
  <p id="empty" hidden>No matching credits. Check the filters or wait for a new credit.</p>
  <button id="more" class="light">Show more</button></section>
  <footer>Original SMS stays on this PC. When paired, eligible credit details sync to the ledger. Totals include pending SMS credits. Confirm the payment independently. No payments are approved or submitted.<br>Observation times use this PC’s clock. Transaction times are displayed as supplied by the bank. Private exports are unencrypted.</footer>`;
let data={},all=[],limit=100,comparison,live,reading,ready=false;
const time=n=>n?new Date(n).toLocaleString():'—';
const money=n=>(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function status() {
  const stale=!live?.at||Date.now()-live.at>75000;
  const disconnected=!rehearsal && !navigator.onLine || live?.online===false;
  const online=data.armed&&!disconnected&&!stale;
  $('dot').className=online?'green':'';
  $('connection').textContent=!data.armed?'Watch paused':disconnected?'Offline or pairing interrupted':stale?'Waiting for authorized CBE tab':'Monitoring CBE conversation';
  $('scan').textContent=live?.at?'Scan '+time(live.at)+' · '+live.shown+' visible · '+live.issues+' skipped or conflicting':'Use the extension on the paired CBE tab to start.';
  const pending=all.filter(Book.isPending),review=pending.filter(r=>r.state==='review'||!r.job).length, queued=pending.length-review;
  const active=reading && Date.now()-reading.at<26000;
  $('sync').textContent=data.gap?'Possible history gap · check earlier messages':!data.armed?'Synchronization paused':active?'Reading official receipt…':queued?queued+' receipt(s) queued':!online?'Awaiting reconnection':!live.shown?'No eligible credits visible':live.issues?'Check skipped or repeated messages':review?'Review required':'Visible credits synchronized';
  $('lastSync').textContent='Last sync '+time(data.lastSync)+' · '+review+' for review';
  $('pending').textContent=pending.length;
}
function draw() {
  const query=$('amount').value.trim(),ft=$('ref').value.trim().toUpperCase(),mode=$('mode').value,bank=$('bank').value;
  const cents=CBE.money(query);
  let list=all;
  $('comparison').hidden=!comparison;
  if(comparison) {
    const result=Assistant.compare(all,comparison);
    $('comparison').textContent=[comparison.source,comparison.ft,comparison.cents?money(comparison.cents)+' ETB':'',result.message].filter(Boolean).join('  ·  ');
    list=result.candidates;
  }
  list=list.filter(r=>(!query||r.cents===cents) && ((r.ft||'').includes(ft)||r.id.toUpperCase().includes(ft)) && (!bank||(r.category||'Unknown')===bank)
    && (!mode||({pending:Book.isPending(r),missing:!r.ft,read:r.state==='receipt',conflict:r.conflict})[mode]));
  $('matches').textContent=list.length+' of '+all.length;
  $('rows').replaceChildren();$('more').hidden=list.length<=limit;$('empty').hidden=!!list.length;
  for(const r of list.slice(0,limit)){
    const tr=$('rows').insertRow();
    const cell=(value,sub,cls='')=>{
      const td=tr.insertCell(),span=document.createElement('span');
      span.textContent=value;span.className=cls;td.append(span);
      if(sub){const el=document.createElement('small');el.textContent=sub;td.append(el);}
      return td;
    };
    cell(r.transactionTime||'Unavailable','Seen '+time(r.observed));
    cell(r.sender||'Unknown',r.senderTail?'•••• '+r.senderTail:'');
    cell(r.bank||'—',r.category||'Unknown');
    cell(money(r.cents),'','number');
    const refCell=cell(r.ft?'Bank FT · '+r.ft:'No bank FT','Internal · '+r.id.toUpperCase(),'mono');refCell.title=r.id;
    if(!rehearsal&&r.originalSms){
      const view=document.createElement('details'),label=document.createElement('summary'),body=document.createElement('p');
      label.textContent='Original SMS · private';body.style.whiteSpace='pre-wrap';body.textContent=r.originalSms;
      view.append(label,body);refCell.append(view);
    }
    const info=[r.reason,r.job?.due&&r.state==='retry'?'Next '+time(r.job.due):''].filter(Boolean).join(' · ');
    const state=cell(Book.status(r),info,'chip '+(r.state==='receipt'?'ok':''));
    if(!rehearsal && data.armed && r.state==='review' && r.job && !r.conflict) {
      const retry=document.createElement('button');retry.className='text';retry.textContent='Retry receipt';
      retry.onclick=()=>chrome.runtime.sendMessage({kind:'retry',id:r.id});state.append(retry);
    }
  }
}
async function read(){
  const snap=rehearsal?demo.read():{data:await chrome.storage.local.get(null),...await chrome.storage.session.get(['live','comparison','reading'])};
  ({data,live,reading}=snap);
  if(rehearsal){
    $('notice').textContent=snap.notice;$('link').textContent=data.online?'Disconnect':'Reconnect';comparison=snap.comparison;
  } else if(!ready && snap.comparison && Date.now()-snap.comparison.at<60000) {
    comparison=snap.comparison;await chrome.storage.session.remove('comparison');
  }
  ready=true;
  all=Book.records(data).sort((a,b)=>b.observed.localeCompare(a.observed));
  $('total').textContent=money(all.reduce((s,r)=>s+r.cents,0));
  $('account').textContent=data.account?'Receiving account •••• '+data.account+'  /  Commercial Bank of Ethiopia':'No receiving account enrolled';
  $('count').textContent=all.length;$('ftCount').textContent=all.filter(r=>r.ft).length;
  status();draw();
}
for(const k of ['amount','ref','mode','bank'])$(k).oninput=()=>{limit=100;draw();};
$('clear').onclick=()=>{for(const k of ['amount','ref','mode','bank'])$(k).value='';comparison=null;if(rehearsal)demo.clear();draw();};
$('more').onclick=()=>{limit+=100;draw();};
$('backup').onclick=()=>{
  const a=document.createElement('a');
  const content={source:rehearsal?'YOAS-SYNTHETIC':'YOAS-CBE',verified:false,credits:Book.entries(data).map(([,r])=>Book.safeRecord(r))};
  a.href=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}));
  a.download='YOAS-credits-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
if(rehearsal){
  for(const id of ['link','add','restart','match','reset'])$(id).onclick=async()=>{
    $('clear').click();await demo.action(id);await read();
  };
  demo.init().then(read);
} else {
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local' || changes.live || changes.reading)read();
  });read();
}
setInterval(status,5000);
