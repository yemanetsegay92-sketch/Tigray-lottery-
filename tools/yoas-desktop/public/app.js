'use strict';
const $ = id => document.getElementById(id);
const key = location.hash.slice(1) || sessionStorage.getItem('localKey');
if (key) sessionStorage.setItem('localKey',key);
history.replaceState(null,'','/');
let ti=false, model, selected, filter='all', reveal=false, refreshID=0, follow=true;
const labels = {
  pilot:['Restricted checkout · test 222','ውሱን ሕቶ · test 222'],
  pilotNote:['Payment verification is separate. Check the admin dashboard for the result.','ክፍሊት በይኑ ይረጋገጽ። ውጽኢቱ ኣብ ናይ ምምሕዳር ገጽ ርአ።'],
  pilotPrivacy:['test 222 · Automatic submission requested · 24-hour inbox · No replies','test 222 · ርእሰ ሰር ሕቶ · መልእኽቲ ን24 ሰዓት · መልሲ የለን'],
  pilot_disabled:['Submission window closed. Review manually.','ግዜ ሕቶ ተዓጽዩ። ብኢድ ኣረጋግጽ።'],
  conversation_changed:['Conversation changed. Check all messages.','ዝርርብ ተቐይሩ። ኩሎም መልእኽትታት ኣረጋግጽ።'],
  lab:['Isolated test · test 222','ናይ ፈተና ጥራይ · test 222'],
  archiveFull:['Storage full · receipt queued until expiry','መኽዘን መሊኡ · ቅብሊት ኣብ መስርዕ ኣሎ'],
  labNote:['Simulated checkout. Payment approval requires separate verification.','ናይ ፈተና ሕቶ። ክፍሊት ብፍሉይ ክረጋገጽ ኣለዎ።'],
  labSubmitted:['Submitted for verification','ንምርግጋጽ ተላኢኹ'],
  labReceipt:['Original receipt retained privately','ዋና ቅብሊት ብምስጢር ተዓቂቡ'],
  labQuantity:['tickets requested','ዝተሓተቱ ትኬታት'],
  unsupported_amount:['Amount must be 10, 20, 30, 40 or 50 ETB.','መጠን ገንዘብ 10፣ 20፣ 30፣ 40 ወይ 50 ብር ክኸውን ኣለዎ።'],
  unclear_amount:['Amount missing or ambiguous.','መጠን ገንዘብ ኣይተነጸረን።'],
  original_missing:['Original file missing.','ዋና ፋይል የለን።'],
  reference_missing_or_ambiguous:['Check the transaction reference.','መለለዪ ቁጽሪ ኣረጋግጽ።'],
  receipt_format_or_size:['Check receipt format or size.','ዓይነት ወይ ዓቐን ፋይል ኣረጋግጽ።'],
  lottery_unavailable:['Lottery settings require review.','ኩነታት ዕጫ ኣረጋግጽ።'],
  checkout_changed:['Checkout changed. Check the receipt and price.','ሕቶ ተቐይሩ። ቅብሊትን ዋጋን ኣረጋግጽ።'],
  upload_rejected:['Receipt upload rejected.','ቅብሊት ኣይተቐበሎን።'],
  duplicate_receipt:['Receipt already used.','ቅብሊት ድሮ ተጠቒምካሉ።'],
  uncertain_submission:['Check the existing request before retrying.','ዝተላእከ ሕቶ ኣረጋግጽ።'],
  bridge_error:['Submission interrupted. Check manually.','ሕቶ ተቛሪጹ። ብኢድ ኣረጋግጽ።'],
  startSync:['Start sync','ምውህሃድ ጀምር'],stopSync:['Stop sync','ምውህሃድ ደው ኣብል'],
  starting:['Connecting…','ይራኸብ ኣሎ…'],connected:['Connected','ተራኺቡ'],syncing:['Syncing…','የወሃህድ ኣሎ…'],
  stopped:['Sync stopped','ደው ኢሉ'],retry:['Offline · retrying','ርክብ የለን · ደጊሙ ይፍትን ኣሎ'],
  disabled:['Intake unavailable','ኣገልግሎት የለን'],deviceAuth:['Check pairing','መሳርሒ ኣረጋግጽ'],
  lastSync:['Last sync','ናይ መወዳእታ ምውህሃድ'],noSync:['Awaiting first sync','ቀዳማይ ርክብ ይጽበ ኣሎ'],
  scope:['Approved test chats only','ዝተፈቐዱ ናይ ፈተና ዝርርባት ጥራይ'],
  inbox:['Request inbox','ዝበጽሑ ሕቶታት'], clip:['Clipboard desk','ክሊፕቦርድ'], requests:['Conversations','ዝርርባት'],
  all:['All requests','ኩሎም ሕቶታት'], matched:['Matched','ዝተዛመደ'], waiting:['Waiting','ዝጽበ'], review:['Needs review','ምርመራ የድልዮ'],
  duplicates:['Duplicates skipped','ዝተሓለፉ ድግማታት'],closed:['Closed','ዝተዓጽወ'], allFilter:['All statuses','ኩሉ ኩነታት'],
  name:['Name','ስም'],phone:['Ethiopian phone','ቁጽሪ ስልኪ'],image:['Screenshot','ስእሊ ስክሪን'],chat:['Conversation','ዝርርብ'],
  arrival:['Message history','ታሪኽ መልእኽትታት'], request:['Request','ሕቶ'],missing:['Not received','ኣይበጽሐን'], alert:['Check manually','ብኢድ ኣረጋግጽ'],
  show:['Show','ኣርኢ'], hide:['Hide','ሕባእ'], next:['Close request','ሕቶ ዕጾ'], cancel:['Cancel','ሰርዝ'],
  privacy:['Encrypted · 24-hour retention. No payments, tickets or replies.','ዝተመስጠረ · 24 ሰዓት። ክፍሊት፣ ትኬት ወይ መልሲ የለን።'],
  clear:['Clear inbox','ዝበጽሑ ኣጽሪ'], guide:['About this desk','ብዛዕባ እዚ መደብ'],
  empty:['No requests here yet.','ኣብዚ ሕጂ ሕቶ የለን።'], choose:['Select a request to inspect its messages.','መልእኽትታት ንምርኣይ ሕቶ ምረጽ።'],
  matchedNote:['All three items received. Check the screenshot manually.','ሰለስቲኦም በጺሖም። ነቲ ስእሊ ብኢድ ኣረጋግጽ።'],
  waitingNote:['Waiting for the missing items in this conversation.','ዝተረፈ ሓበሬታ ካብዚ ዝርርብ ይጽበ ኣሎ።'],
  reviewNote:['Check the original chat before closing.','ቅድሚ ምዕጻው ነቲ ዝርርብ ኣረጋግጽ።'],
  closedNote:['Closed locally. New messages start a new request.','ኣብዚ ተዓጽዩ። ሓድሽ መልእኽቲ ሓድሽ ሕቶ ይጅምር።'],
  names:['Different names found.','ዝተፈላለዩ ኣስማት ተረኺቦም።'], phones:['Different phone numbers found.','ዝተፈላለዩ ቁጽርታት ስልኪ ተረኺቦም።'],
  images:['Multiple screenshots received.','ልዕሊ ሓደ ስእሊ በጺሑ።'], forward:['Forwarded message. Check the source.','ዝተመሓላለፈ መልእኽቲ። ምንጩ ኣረጋግጽ።'],
  invalidPhone:['Check the phone format.','ቁጽሪ ስልኪ ኣረጋግጽ።'],unclearName:['Uncertain name.','ስም ንጹር ኣይኮነን።'],
  reused:['This image was already used. It was withheld.','እዚ ስእሊ ቅድሚ ሕጂ ተጠቒሙ እዩ። ደጊሙ ኣይተቐበሎን።'],
  timeout:['The 30-minute matching window ended.','ናይ 30 ደቓይቕ ግዜ ተወዲኡ።'], limit:['Too many items.','ብዙሓት መልእኽትታት በጺሖም።'],
  deleted:['A deleted message was removed.','ዝተደምሰሰ መልእኽቲ ተኣልዩ።'], edited:['An edited message was withdrawn.','ዝተቐየረ መልእኽቲ ተኣልዩ።'],
  imageError:['Image unavailable, too large or unsupported.','ስእሊ ኣይተረኽበን ወይ ክንበብ ኣይከኣለን።'],
  storage:['Local storage unavailable or full.','መኽዘን መሊኡ ወይ ኣይተረኽበን።'],
  clearHelp:['Erase the local requests and pictures. Pending deliveries can still arrive. Duplicate protection stays active for 24 hours.','ሕቶታትን ስእልታትን ካብዚ ኮምፒዩተር ይድምሰሱ። መከላኸሊ ድግማት ን24 ሰዓት ይቕጽል።'],
  closeHelp:['Finish this match on this PC. Further messages start a separate request. This does not approve a payment or notify anyone.','እዚ ሕቶ ኣብዚ ኮምፒዩተር ይዕጾ። ዝቕጽል መልእኽቲ ሓድሽ ሕቶ ይጅምር። ክፍሊት ኣየረጋግጽን፣ መልእኽቲ ኣይልእኽን።'],
  lost:['Local connection lost. Check the YOAS window and reopen its private link.','ርክብ ተቛሪጹ። ናይ YOAS መራኸቢ ደጊምካ ክፈት።'],
  stale:['Request changed. Check the latest details and try again.','ሕቶ ተቐይሩ። ኣረጋጊጽካ ደጊምካ ፈትን።'],
  matchInfo:['Each chat has 30 minutes to collect a name, Ethiopian mobile and photo. A match means the three items are present. Inspect the image yourself. Conflicts stay visible for manual review.','ኣብ ነፍሲ ወከፍ ዝርርብ ስም፣ ቁጽሪ ስልኪ ኢትዮጵያን ስእልን ኣብ 30 ደቓይቕ ይእከቡ። ምዝማድ ሰለስቲኦም ምብጽሖም የመልክት። ስእሊ ባዕልኻ ኣረጋግጽ።'],
  connectionInfo:['Stop pauses this PC. The webhook keeps encrypted messages for up to 24 hours. Start resumes delivery. Leave the desktop process running. Your browser can be closed.','ደው ምባል ነዚ ኮምፒዩተር ጥራይ እዩ። መልእኽትታት ክሳብ 24 ሰዓት ይዕቀቡ። ደጊምካ ጀምር።'],
  clipboardInfo:['Clipboard capture is separate. It sees new copies from any app only during the 60-second window you start. Use fictional data.','ክሊፕቦርድ ፍሉይ እዩ። ን60 ካልኢት ምስ ኣበገስካዮ ካብ ኩሉ መደብ ዝተቐድሐ ይርኢ። ናይ ፈተና ሓበሬታ ተጠቐም።'],
};
const t = name => labels[name]?.[+ti] || name;
const paths={
  clipboard:'M9 5H6a2 2 0 0 0-2 2v13h16V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h6',
  globe:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  help:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M9 9a3 3 0 1 1 4 2.8q-1 .2-1 2M12 17h.01',
  replay:'M3 11a9 9 0 1 1 2.6 7M3 4v7h7',add:'M12 5v14M5 12h14',x:'M5 5l14 14M5 19 19 5',
  all:'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',
  matched:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M7.5 12l3 3 6-6',
  waiting:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M12 6v6l4 2',
  review:'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v4m0 4h.01',
  duplicates:'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 16H3V3h13v1',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v6m4-6v6',
  image:'M3 4h18v16H3zM3 17l5-5 4 4 3-3 6 6M14 9a1 1 0 1 1 2 0 1 1 0 1 1-2 0',
  name:'M8 7a4 4 0 1 1 8 0 4 4 0 0 1-8 0M4 21v-2q0-5 8-5t8 5v2',
  phone:'M7 2h10v20H7zM11 18h2',
  zoom:'M3 10a7 7 0 1 1 14 0 7 7 0 1 1-14 0M15 15l6 6M7 10h6m-3-3v6',
  closed:'M3 3h18v5H3zM5 8v12h14V8M10 12h4'
};

function el(tag,cls='',text='') {
  const e=document.createElement(tag);
  if (cls) e.className=cls;
  if (text) e.textContent=text;
  return e;
}
function icon(type) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for (const [k,v] of Object.entries({viewBox:'0 0 24 24',class:'icon',fill:'none',stroke:'currentColor',
    'stroke-width':'1.85','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true})) svg.setAttribute(k,v);
  const p=document.createElementNS(svg.namespaceURI,'path');
  p.setAttribute('d',paths[type] || paths.review);svg.append(p);
  return svg;
}
function decorate(e,type,txt) {e.replaceChildren(icon(type),txt);return e;}
const stamp = (n,seconds=false)=> new Date(n*1000).toTimeString().slice(0,seconds?8:5);
const pad = n=>String(n).padStart(3,'0');
const phone = (p,masked)=>masked?'••• ••• '+p.slice(-4):[p.slice(0,3),p.slice(3,6),p.slice(6)].join(' ');
const filterTypes=['all','matched','waiting','review','closed'];
function translate() {
  document.documentElement.lang=ti?'ti':'en';
  document.querySelectorAll('[data-t]').forEach(e=>e.textContent=t(e.dataset.t));
  $('language').textContent=ti?'English':'ትግርኛ';
  document.querySelectorAll('[data-icon]').forEach(e=>e.replaceChildren(icon(e.dataset.icon),e.textContent));
  $('info').ariaLabel=t('guide');
  $('filter').ariaLabel=t('allFilter');
  document.querySelectorAll('.dialogbar .x').forEach(e=>e.ariaLabel=t('cancel'));
  $('filter').replaceChildren(...filterTypes.map(s=>new Option(t(s==='all'?'allFilter':s),s)));
  if (model) render();
}
function selectStatus(state) {
  filter=state;selected=null;reveal=false;follow=false;
  render();
}
function badge(state) {return decorate(el('span','tag '+state),state,t(state));}
function nameOf(r) {return r.names[0] || t('request')+' '+pad(r.number);}
function conversation(r) {
  return t('chat')+' '+r.chat;
}
function listRow(r) {
  const b=el('button','row'+(selected===r.id?' selected':''));
  b.setAttribute('aria-pressed',String(selected===r.id));
  const initials=r.names[0]?.split(' ').slice(0,2).map(s=>s[0]).join('').toUpperCase() || '–';
  const summary=el('span','summary');
  const shortPhone=r.phones.length===1?'  ·  '+phone(r.phones[0],true):'';
  summary.append(el('strong','',nameOf(r)),el('small','',conversation(r)+shortPhone));
  b.append(el('span','avatar c'+((6-r.number%6)%6),initials),summary,badge(r.state),el('time','',stamp(r.at)));
  b.onclick=()=>{
    selected=r.id;follow=false;reveal=false;render();
    if (innerWidth<=880) $('detail').scrollIntoView({block:'start',behavior:'smooth'});
  };
  return b;
}
function empty(label) {
  const d=el('div','empty');d.append(icon('all'),el('p','',t(label)));return d;
}
const urls = new Map();
function clearImages() {
  for(const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();$('zoom').close();$('large').removeAttribute('src');
}
async function loadShot(id,img) {
  try {
    if (!urls.has(id)) {
      const blob=await (await api('/image/'+id)).blob();
      if (!img.isConnected) return;
      urls.set(id,URL.createObjectURL(blob));
    }
    img.src=urls.get(id);
  } catch {img.alt=t('imageError');}
}
function detail(r) {
  const target=$('detail');
  const identity=r?[r.id,r.version,reveal,ti].join('/'):'empty'+ti;
  if(target.dataset.identity===identity) return;
  target.dataset.identity=identity;
  clearImages();
  if (!r) return target.replaceChildren(empty('choose'));
  const top=el('div','matchhead');
  top.append(el('h2','',t('request')+' #'+pad(r.number)),badge(r.state));
  const body=el('div','details'), box=el('div','box'),info=el('div','info');
  const field=(label,values)=>{
    const f=el('div','field');
    f.append(el('span','',t(label)));
    for (const v of values) f.append(el('b','',v));
    if(!values.length) f.append(el('b','missing',t('missing')));
    info.append(f);return f;
  };
  field('name',r.names);
  const tel=field('phone',r.phones.map(p=>phone(p,!reveal)));
  if (r.phones.length) {
    const button=el('button','',t(reveal?'hide':'show'));
    button.onclick=()=>{reveal=!reveal;detail(r);};tel.append(button);
  }
  field('chat',['Telegram · '+conversation(r).split(' ').at(-1)]);
  const pics=el('div','picture');
  if(!r.images.length) {pics.classList.add('emptyshot');pics.append(icon('image'),t('missing'));}
  for(const id of r.images) {
    if (r.documents?.includes(id)) {
      pics.append(el('span','muted',t('labReceipt')));
      continue;
    }
    const button=el('button'),img=el('img'),indicator=el('span');
    img.alt=t('image');
    button.title=t('image');
    if(r.images.length===1) {indicator.append(icon('zoom'));button.append(indicator);}
    button.append(img);
    button.onclick=()=>{if(img.src){$('large').src=img.src;$('zoom').showModal();}};
    pics.append(button);
    loadShot(id,img);
  }
  box.append(info,pics);body.append(box);
  if(r.bridge){
    const b=r.bridge;
    const panel=el('div','labpanel'),label=el('div','lablabel');
    label.append(el('span','',t(b.pilot?'pilot':'lab')),el('strong','',b.status==='submitted'?t('labSubmitted'):t('review')));
    panel.append(label);
    if(Number.isInteger(b.amountMinor)){
      const total=el('div','labtotal');
      total.append(el('strong','',(b.amountMinor/100).toFixed(2)+' ETB'));
      if(b.quantity)total.append(el('span','',b.quantity+' '+t('labQuantity')));
      panel.append(total);
    }
    body.append(panel);
  }
  if(r.flags.length) body.append(decorate(el('div','hint review'),'review',r.flags.map(t).join(' ')));
  const timeline=el('div','timeline'),ol=el('ol');
  timeline.append(el('h3','',t('arrival')),ol);
  for (const p of r.timeline) {
    const li=el('li'),step=el('span','step');
    step.append(icon(p.kinds[0]));
    li.append(step,p.kinds.map(t).join(' + '),el('time','',stamp(p.at,true)));
    ol.append(li);
  }
  if(r.repeats) timeline.append(decorate(el('div','tally'),'duplicates',t('duplicates')+' · '+r.repeats));
  body.append(timeline);
  const bottom=el('div','detailbottom');
  bottom.append(el('span','muted',t(r.state==='matched'&&r.bridge?.status==='submitted'?(r.bridge.pilot?'pilotNote':'labNote'):r.state+'Note')));
  if(r.state!=='closed') {
    const button=decorate(el('button','btn'),'closed',t('next'));
    button.onclick=()=>ask('next','closeHelp',()=>post('/close',{id:r.id,version:r.version}));
    bottom.append(button);
  }
  target.replaceChildren(top,body,bottom);
}
function render() {
  const privacy=model.pilot?'pilotPrivacy':model.rows.some(r=>r.bridge?.pilot)?'pilot':'privacy';
  $('privacy').replaceChildren(icon('lock'),t(privacy));
  const counts={all:model.rows.length,duplicates:model.duplicates};
  for (const k of filterTypes.slice(1)) counts[k]=model.rows.filter(r=>r.state===k).length;
  $('metrics').replaceChildren(...['all','matched','waiting','review','duplicates'].map(s=>{
    const metric=el(s==='duplicates'?'div':'button','metric'), tile=el('span','tile '+s),info=el('span');
    tile.append(icon(s));info.append(el('small','',t(s)),el('strong','',String(counts[s])));
    metric.append(tile,info);
    if (s!=='duplicates') metric.onclick=()=>selectStatus(s);
    return metric;
  }));
  $('clipboard').href=model.clipboard;
  const live=['connected','syncing'].includes(model.status);
  $('mode').className='mode '+(live?'live':['stopped','starting'].includes(model.status)?'':'warning');
  $('mode').textContent=t(model.status);
  $('lastSync').textContent=model.lastSync?t('lastSync')+' · '+stamp(model.lastSync,true):t('noSync');
  $('toggle').className=model.running?'btn':'btn primary';
  $('toggle').textContent=t(model.running?'stopSync':'startSync');
  $('toggle').disabled=model.status==='storage';
  $('filter').value=filter;
  const shown=model.rows.filter(r=>filter==='all'||r.state===filter);
  if (follow || !shown.some(r=>r.id===selected)) {
    if(selected!==shown[0]?.id) reveal=false;
    selected=shown[0]?.id;
  }
  $('rows').replaceChildren(...(shown.length?shown.map(listRow):[empty('empty')]));
  detail(shown.find(r=>r.id===selected));
}
async function api(path,body) {
  const options={headers:{'X-Desk':key}};
  if(body) {
    options.method='POST';options.headers['Content-Type']='application/json';
    options.body=JSON.stringify(body);
  }
  const res=await fetch(path,options);
  if(!res.ok) throw Error(String(res.status));
  return res;
}
function notice(msg) {$('notice').hidden=!msg;$('notice').textContent=msg?t(msg):'';}
async function refresh() {
  const id=++refreshID;
  try {
    const next=await (await api('/state')).json();
    if(id!==refreshID) return;
    if($('notice').textContent===t('lost')) notice('');
    if(model?.revision===next.revision) return;
    model=next;render();
  } catch {
    if(id!==refreshID) return;
    notice('lost');clearImages();$('toggle').disabled=true;$('mode').textContent=t('lost');
    model=null;$('rows').replaceChildren();$('detail').replaceChildren();$('detail').dataset.identity='';
    $('metrics').replaceChildren();
  }
}
async function post(path,body={}) {
  notice('');
  try {
    await api(path,body);
    if(path==='/clear') {selected=null;follow=true;filter='all';reveal=false;}
    await refresh();return true;
  } catch {notice('stale');await refresh();return false;}
}
function ask(label,help,action) {
  $('prompt').textContent=$('proceed').textContent=t(label);
  $('explain').textContent=t(help);
  $('proceed').onclick=()=>{$('confirm').close();action();};
  $('confirm').showModal();
}
$('filter').onchange=e=>selectStatus(e.target.value);
$('language').onclick=()=>{ti=!ti;translate();};
$('mode').onclick=$('info').onclick=()=>{
  const area=$('instructions');area.replaceChildren();
  for(const [title,body] of [['inbox','matchInfo'],['scope','connectionInfo'],['clip','clipboardInfo']]) {
    area.append(el('h3','',t(title)),el('p','',t(body)));
  }
  $('help').showModal();
};
$('toggle').onclick=async()=>{
  if (!model) return;
  $('toggle').disabled=true;
  await post('/sync',{running:!model.running});
  if(model) render();
};
$('clear').onclick=()=>{
  if(!model) return;
  const revision=model.revision;
  ask('clear','clearHelp',()=>post('/clear',{revision}));
};
for (const button of document.querySelectorAll('.x')) button.onclick=()=>button.closest('dialog').close();
window.addEventListener('pagehide',clearImages);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && reveal && model) {reveal=false;render();}
});
translate();
refresh();
setInterval(refresh,650);
