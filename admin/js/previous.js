'use strict';
(()=>{
  const keys=['name','phone','ticket','reference','saleDate'];
  function parseCSV(input){
    const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    const data=[],seen=new Set(),refs=new Set();
    let row=[],value='',quote=false,closed=false;
    const invalid=()=>{throw Error('Check the CSV quoting near row '+(data.length+1));};
    for(let i=0;i<=text.length;i++){
      const c=text[i]??'\n';
      if(quote){
        if(c==='"'&&text[i+1]==='"'){value+='"';i++;}
        else if(c==='"'){quote=false;closed=true;}
        else if(c==='\n')invalid();else value+=c;
      }else if(c===','||c==='\n'){
        row.push(value);value='';closed=false;
        if(c==='\n'){
          if(row.length!==1||row[0]!=='')data.push(row);
          row=[];
        }
      }else if(closed)invalid();
      else if(c==='"'){if(value)invalid();quote=true;}
      else value+=c;
    }
    const cols=data.shift()?.map(v=>v.trim().toLowerCase().replace(/[^a-z]/g,''));
    const idx=[['name','customername'],['phone','phonenumber'],['ticket','ticketnumber','originalticketnumber'],
      ['reference','paymentreference'],['saledate','date']].map(names=>cols?.findIndex(c=>names.includes(c))??-1);
    if(!data.length||idx.some((i,k)=>i<0&&k!==3)||cols.length!==idx.filter(i=>i>=0).length)
      throw Error('Use the CSV template headers and include at least one sale.');
    return data.map((r,i)=>{
      const v=Object.fromEntries(keys.map((k,n)=>[k,r[idx[n]]??'']));
      if(r.length!==cols.length||!/^\d{1,128}$/.test(v.ticket))throw Error('Check row '+(i+2)+'. Keep ticket numbers as text.');
      const n=v.ticket.replace(/^0+(?=\d)/,''),ref=v.reference.replace(/\s/g,'').toUpperCase();
      if(seen.has(n)||ref&&refs.has(ref))throw Error('Duplicate ticket or payment at row '+(i+2)+'.');
      seen.add(n);if(ref)refs.add(ref);return v;
    });
  }
  if(typeof module!=='undefined')module.exports=parseCSV;
  if(typeof window==='undefined')return;
  window.previousSales=(call)=>{
    const section=document.getElementById('previous');
    section.innerHTML='<details><summary><b>Previously Sold Tickets</b></summary>'+
      '<p>Administrator only · One original ticket per sale. Use digits as printed. A sale date is required. Dates use Ethiopian local time and the Gregorian calendar.</p>'+
      '<form autocomplete="off"><label>Customer name <input name="name" required maxlength="120"></label> '+
      '<label>Phone number <input type="tel" name="phone" required></label> '+
      '<label>Original ticket number <input type="text" name="ticket" required inputmode="numeric" pattern="[0-9]{1,128}"></label> '+
      '<label>Payment reference (optional) <input name="reference" maxlength="180"></label> '+
      '<label>Sale date <input name="saleDate" type="date" required></label> <button>Record sale</button></form>'+
      '<p>Bulk import · Use UTF-8 and YYYY-MM-DD. Keep the ticket and phone columns as text. Each group of 50 saves together. If one fails, prior groups stay saved.</p>'+
      '<button type="button" data-template>CSV template</button> <input type="file" accept=".csv,text/csv"> <button type="button" data-import>Import CSV</button>'+
      '<p role="status"></p><label>Find a sale <input data-find maxlength="180" placeholder="Name, phone, ticket or reference"></label> <button type="button" data-export>Export sales CSV and daily totals</button><pre data-breakdown></pre><button type="button" data-report>Sales &amp; draw eligibility</button> <button type="button" hidden data-more>Next 100</button> <button type="button" data-pool>Export eligible ticket numbers</button>'+
      '<div style="overflow:auto"><table><thead><tr><th>Ticket</th><th>Customer</th><th>Phone</th><th>Payment reference</th><th>ETB</th><th>Source</th><th>Sale date</th><th>Recorded by</th><th>Imported at</th><th>Draw eligible</th></tr></thead><tbody></tbody></table></div></details>'+
      '<details><summary>Payment review</summary><p>Compare references privately. The lists are independent. Amounts and timing alone cannot establish a match.</p>'+
      '<button type="button" data-bank>Load review lists</button><p data-bank-note></p>'+
      '<h4>Sender receipts in review · up to 100</h4><div data-senders></div>'+
      '<h4>Unclaimed or conflicting credits among the latest 100 CBE notices</h4><div data-credits></div></details>';
    const get=s=>section.querySelector(s),file=get('[type=file]'),form=get('form'),status=get('[role=status]'),body=get('tbody'),more=get('[data-more]');
    let next,version=0,busy=false;
    const run=fn=>async e=>{
      e.preventDefault();if(busy||section.hidden)return;
      busy=true;const v=version;
      try{await fn(v);}catch(err){if(v===version)status.textContent=err.message;}
      finally{busy=false;}
    };
    function reset(){
      version++;get('[data-find]').value='';get('[data-breakdown]').textContent='';form.reset();file.value='';body.replaceChildren();next=null;more.hidden=true;
      status.textContent='';for(const d of section.querySelectorAll('details'))d.open=false;
      for(const id of ['senders','credits','bank-note'])get('[data-'+id+']').replaceChildren();
      section.hidden=true;
    }
    async function report(v,after){
      const r=await call({op:'history-report',search:get('[data-find]').value.trim(),after});
      if(v!==version)return;
      body.replaceChildren();
      for(const item of r.rows){
        const row=body.insertRow();
        for(const x of [item.ticket,item.name,item.phone,item.reference,item.price,[item.channel,item.method].join(' / '),item.date,item.by,item.importedAt?new Date(item.importedAt).toLocaleString():'',item.eligible?'Yes':'No'])row.insertCell().textContent=x;
      }
      next=r.after;more.hidden=!next;
      status.textContent=r.total+' matching tickets.';
    }
    const submit=async(v,rows)=>{
      if(v!==version||!confirm('Record '+rows.length+' previously sold ticket(s) as eligible for the draw? No payment or new ticket will be created.'))return;
      let offset=0;
      while(offset<rows.length){
        if(v!==version)return;
        status.textContent='Saved '+offset+' of '+rows.length;
        const batch=rows.slice(offset,offset+50);
        try{
          const r=await call({op:'history-import',rows:batch});
          if(r.imported!==batch.length)throw Error('Check report before retrying.');
        }catch(e){throw Error(offset+' confirmed saved. Check sales '+(offset+1)+'–'+(offset+batch.length)+' in the report before retrying. '+e.message);}
        offset+=batch.length;
      }
      if(v!==version)return;
      status.textContent='Saved '+offset+' previously sold ticket(s).';form.reset();file.value='';await report(v);
    };
    form.onsubmit=run(v=>submit(v,[Object.fromEntries(new FormData(form))]));
    get('[data-import]').onclick=run(async v=>{
      const f=file.files[0];if(!f||f.size>20*1024*1024)throw Error('Choose a CSV up to 20 MB.');
      await submit(v,parseCSV(new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())));
    });
    get('[data-template]').onclick=()=>{
      const a=document.createElement('a');a.download='previously-sold.csv';
      a.href=URL.createObjectURL(new Blob(['\uFEFF'+keys.join(',')+'\r\n'],{type:'text/csv'}));a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    };
    get('[data-bank]').onclick=run(async v=>{
      get('[data-bank-note]').textContent='Loading…';
      const r=await call({op:'bank-review'});
      if(v!==version)return;
      for(const id of ['senders','credits']){
        const box=get('[data-'+id+']');box.replaceChildren();
        for(const item of r[id]){
          const p=document.createElement('p');
          p.textContent=[item.reference,item.cents==null?'Amount unknown':(item.cents/100).toFixed(2)+' ETB',item.state].join(' · ');
          box.append(p);
        }
        if(!r[id].length)box.textContent='None in this view.';
      }
      get('[data-bank-note]').textContent='Last checked '+new Date().toLocaleString();
    });
    get('[data-pool]').onclick=run(async v=>{
      const eligible=[],seen=new Set();
      let after,expected;
      do{
        const batch=await call({op:'history-report',after});
        if(v!==version)return;
        if(expected===undefined)expected=batch.total;
        if(expected!==batch.total)throw Error('Sales changed. Export again when sales are paused.');
        for(const item of batch.rows){
          if(!/^\d+$/.test(item.ticket))throw Error('Missing or invalid ticket number. Review sales first.');
          const key=item.ticket.replace(/^0+(?=\d)/,'');
          if(seen.has(key))throw Error('Duplicate in registry. Review sales first.');
          seen.add(key);
          if(item.eligible)eligible.push(item.ticket);
        }
        after=batch.after;
        status.textContent='Checked '+seen.size+' registered tickets.';
      }while(after);
      if(seen.size!==expected)throw Error('Ticket count changed or incomplete. Reconcile before the draw.');
      if(!eligible.length)throw Error('No eligible tickets recorded.');
      const a=document.createElement('a');a.download='round-4-eligible-tickets.txt';
      a.href=URL.createObjectURL(new Blob([eligible.join('\r\n')+'\r\n'],{type:'text/plain'}));a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),3000);
      status.textContent='Exported '+eligible.length+' eligible numbers. No draw was performed.';
    });
    get('[data-export]').onclick=run(async v=>{
      const search=get('[data-find]').value.trim();
      const columns=['ticket','name','phone','reference','price','channel','method','date','by','importedAt','eligible'];
      const quote=x=>{const s=String(x??'');return '"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';};
      const csv=[columns.join(',')],seen=new Set(),stats=new Map();
      let after,total,amount=0;
      do{
        const batch=await call({op:'history-report',search,after});
        if(v!==version)return;
        total??=batch.total;
        if(total!==batch.total)throw Error('Register changed. Export again.');
        for(const r of batch.rows){
          if(seen.has(r.ticket))throw Error('Repeated ticket. Check the register.');
          seen.add(r.ticket);amount+=r.price;
          const bucket=[r.date,r.channel,r.method].join(' / ');
          stats.set(bucket,(stats.get(bucket)||0)+1);
          csv.push(columns.map(k=>quote(r[k])).join(','));
        }
        after=batch.after;status.textContent='Read '+seen.size+' of '+total;
      }while(after);
      if(seen.size!==total)throw Error('Incomplete report. Export again.');
      const a=document.createElement('a');a.download='dan-mart-sales.csv';
      a.href=URL.createObjectURL(new Blob(['\uFEFF'+csv.join('\r\n')],{type:'text/csv;charset=utf-8'}));
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
      status.textContent=total+' tickets · '+amount.toLocaleString()+' ETB face value. Import ticket and phone columns as text.';
      get('[data-breakdown]').textContent=[...stats].sort().map(([k,n])=>k+' · '+n+' tickets').join('\n');
    });
    get('[data-report]').onclick=run(v=>report(v));more.onclick=run(v=>report(v,next));
    return {reset,visible:ok=>{if(ok)section.hidden=false;else if(!section.hidden)reset();}};
  };
})();
