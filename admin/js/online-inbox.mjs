export function init({online,operator,api,run,$,notice}){
 const title=online==='danmart'?'Dan Mart Final':'Dan Mart Test';
 document.title=document.querySelector('h1').textContent=title;
 const link=document.createElement('a');link.href=operator?'?admin=1':'?operator=1';
 link.textContent=operator?'Administrator sign-in':'Operator inbox · pair this browser';
 $('notice').before(link);
 for(const id of ['grant','revoke','support'])$(id).hidden=true;
 const form=$('submit');form.parentElement.open=true;
 $('file').before('Paste a screenshot, drop a receipt here or select a file. Images up to 420 KiB, PDFs up to 2 MiB.');
 const select=document.createElement('select');select.setAttribute('aria-label','Messaging platform');
 for(const platform of ['telegram','whatsapp','imo'])select.add(new Option(platform,platform));
 $('person').before(select);
 let platform='telegram';
 select.onchange=()=>{platform=select.value};
 form.addEventListener('reset',()=>queueMicrotask(()=>select.value=platform));
 function receipt(e,files){
  if(form.inert||!files?.length||$('work').hidden||$('file').disabled)return;
  e.preventDefault();
  if(files.length!==1||! /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(files[0].type))return notice('Choose one PNG, JPEG, WebP or PDF.');
  const transfer=new DataTransfer();transfer.items.add(files[0]);$('file').files=transfer.files;
  $('file').dispatchEvent(new Event('input',{bubbles:true}));form.parentElement.open=true;
 }
 document.addEventListener('paste',e=>receipt(e,e.clipboardData.files));
 form.ondragover=e=>e.preventDefault();form.ondrop=e=>receipt(e,e.dataTransfer.files);
 const panel=document.createElement('section');form.parentElement.after(panel);
 panel.innerHTML='<strong role="status"></strong><div hidden><p></p><textarea readonly rows="10" style="width:95%"></textarea><br><button style="background:#164c42;color:white;font-weight:bold">COPY MESSAGE</button><button>Print confirmation</button></div>';
 const status=panel.querySelector('strong'),box=panel.querySelector('div'),text=panel.querySelector('textarea');
 function clear(){box.hidden=true;text.value='';status.textContent='';box.querySelector('p').textContent=''}
 form.addEventListener('input',clear);form.addEventListener('reset',clear);
 function show(d){
  status.textContent='Approved · '+d.channel+' · '+d.name+' · '+d.phone+' · Ticket '+d.ticket+' · '+d.amount+' ETB';
  box.querySelector('p').textContent='Verify the original conversation before pasting.';
  text.value=d.draft;box.hidden=false;panel.scrollIntoView({block:'nearest'});
 }
 box.querySelector('button').onclick=run(async()=>{await navigator.clipboard.writeText(text.value);box.querySelector('p').textContent='Copied. Check the recipient before sending.'});
 box.lastElementChild.onclick=run(()=>{
  const w=window.open('','_blank');if(!w)throw Error('Allow printing in this browser.');
  w.document.body.style.whiteSpace='pre-wrap';w.document.body.textContent=text.value;w.print();w.close();
 });
 const settings=document.createElement('section');$('management').append(settings);
 settings.innerHTML='<button>Load reply template and collector status</button><div hidden><p></p><textarea maxlength="2000" rows="10" style="width:95%"></textarea><p>{name} · {phone} · {ticket} · {amount}</p><button>Save reply template</button><button>Pair CBE collector</button><button>Revoke collector</button><input readonly hidden aria-label="Collector code"></div><br><input placeholder="Original ticket number" inputmode="numeric"><button>Retrieve confirmation</button><br><input type="date"><button>Daily sales by employee</button><pre></pre>';
 const [load,save,pair,revoke,find,report]=settings.querySelectorAll('button');
 const [code,ticket,date]=settings.querySelectorAll('input'),template=settings.querySelector('textarea');
 date.value=new Date(Date.now()+10800000).toISOString().slice(0,10);
 load.onclick=run(async()=>{
  const v=await api({op:'preferences'});template.value=v.template;settings.querySelector('div').hidden=false;
  settings.querySelector('p').textContent='CBE ····'+v.tail+' · '+(v.paired?'paired':'unpaired');
 });
 save.onclick=run(async()=>{await api({op:'template',text:template.value});notice('Reply template saved.')});
 pair.onclick=run(async()=>{
  code.value=(await api({op:'collector-code'})).code;code.hidden=false;code.select();
  settings.querySelector('p').textContent='Copy into the authorized CBE collector within ten minutes.';
  setTimeout(()=>{code.value='';code.hidden=true},600000);
 });
 revoke.onclick=run(async()=>{if(confirm('Revoke this collector and all pending collector codes?')){await api({op:'revoke-collector'});code.value='';load.click()}});
 find.onclick=run(async()=>{clear();show(await api({op:'draft',ticket:ticket.value.trim()}))});
 report.onclick=run(async()=>{
  const {rows}=await api({op:'daily',date:date.value});
  const lines=rows.map(r=>[r.operator,r.channel,r.tickets,r.cents/100+' ETB'].join(' · '));
  settings.querySelector('pre').textContent=['Ethiopia · '+date.value+' · '+rows.reduce((n,r)=>n+r.tickets,0)+' tickets · '+rows.reduce((n,r)=>n+r.cents,0)/100+' ETB',...lines].join('\n');
 });
 return {show,platform:()=>platform,sync(v){if(operator){select.disabled=true;select.value=platform=v.scope}},
  clear(){clear();code.value=template.value=ticket.value='';settings.querySelector('pre').textContent='';settings.querySelector('div').hidden=true},
  async result(data){
   clear();status.textContent=data.state+' · Receipt reference '+(data.reference||'unreadable');
   if(data.state==='approved'){show(await api({op:'draft',id:data.id}));if(data.reference)status.textContent+=' · Receipt '+data.reference}
  }};
}
