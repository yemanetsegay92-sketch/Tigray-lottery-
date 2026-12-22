export async function open(auth){
 const host=document.getElementById('dm4');
 let area=document.getElementById('onlineRegisters');
 if(!area){area=document.createElement('div');area.id='onlineRegisters';host.querySelector('h2').after(area)}
 area.replaceChildren();
 const owner=auth.currentUser;
 const section=document.createElement('div');area.append(section);
 for(const id of ['danmart-test','danmart']){
  const test=id==='danmart-test',title=test?'Dan Mart Test':'Dan Mart Final';
  const panel=document.createElement('details');section.append(panel);
  panel.innerHTML='<summary></summary><form autocomplete="off"><p role="status"></p><label>Administrator · verified Dan Mart staff email <input type="email"></label><label><input type="checkbox"> Use my General Manager session for Test</label><br><label>CBE receiving account <input inputmode="numeric" pattern="[0-9]{13}" required></label><label>Account holder <input required maxlength="96"></label><label>Ticket price (ETB) <input required type="number" min="1" step=".01"></label><br><button>Save while paused</button><button type="button">Start sales</button><button type="button">Pause sales</button><button type="button" hidden>Close for draw</button> <a></a></form>';
  const heading=panel.querySelector('summary'),form=panel.querySelector('form'),note=form.querySelector('p'),link=form.querySelector('a');
  const [email,self,account,holder,price]=form.querySelectorAll('input');
  const [save,start,pause,close]=form.querySelectorAll('button');
  self.parentElement.hidden=!test;heading.textContent=title+' · settings';form.hidden=true;
  self.onchange=()=>email.disabled=self.checked;
  async function api(op,fields={}){
   if(!owner||auth.currentUser!==owner)throw Error('Sign in again');
   const token=await owner.getIdToken();
   const response=await fetch('/api/admin/approvals',{method:'POST',cache:'no-store',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({action:'danmart-manage',lotteryId:id,payload:{op,...fields}})});
   const result=await response.json();
   if(!result.ok||owner!==auth.currentUser)throw Error(result.error||'Refresh the dashboard');
   return result;
  }
  let current;
  async function refresh(){
   const v=current=await api('settings');
   form.hidden=false;
   heading.textContent=title+' · '+(v.closed?'Closed':v.active?'Active':'Paused');
   note.textContent=v.closed?'Registration closed':v.active?'Sales enabled':v.ready?'Verify the receiving account before starting.':'Sales locked by deployment settings.';
   self.checked=v.self;email.value=v.email;account.value=v.number;holder.value=v.holder;price.value=v.price;
   for(const input of [save,self,email,account,holder,price])input.disabled=v.active||v.closed;
   if(v.self)email.disabled=true;
   start.hidden=v.closed||!v.ready||v.active||!v.revision;pause.hidden=!v.active;
   close.hidden=v.closed||!v.canClose||v.active||!v.revision;
   link.href='/'+id+(v.self?'?manager=1':'');link.textContent='Open '+(test?'Test':'Final');
  }
  function perform(fn){return async e=>{
   e.preventDefault();if(form.inert)return;form.inert=true;
   try{await fn();await refresh()}catch(err){note.textContent=err.message.replaceAll('_',' ');form.hidden=false;if(!current)save.disabled=true}
   finally{form.inert=false}
  }}
  form.onsubmit=perform(async()=>{
   if(!confirm('Save '+title+'? Reconnect its collector and verify the account before enabling sales. Changing administrator revokes paired browsers.'))return;
   await api('save',{revision:current.revision,self:self.checked,email:email.value.trim(),number:account.value.trim(),holder:holder.value.trim().replace(/ +/g,' ').toUpperCase(),price:Number(price.value)});
  });
  pause.onclick=perform(()=>api('pause',{revision:current.revision}));
  start.onclick=perform(async()=>{
   if(!confirm('Start real sales for '+title+' at '+current.price+' ETB? Confirm '+current.holder+' against independent bank records and reconcile historical sales first.'))return;
   const number=prompt('Re-enter the verified receiving account number.');
   if(number)await api('start',{revision:current.revision,number,verified:true,confirm:prompt('Type '+id+' to authorize sales')});
  });
  close.onclick=perform(()=>api('close',{revision:current.revision,confirm:prompt('Permanently close sales for draw. Type '+id)}));
  panel.ontoggle=perform(async()=>{});
 }
 const h=document.createElement('h3');h.textContent='Existing Dan Mart Round 4';section.append(h);
}
