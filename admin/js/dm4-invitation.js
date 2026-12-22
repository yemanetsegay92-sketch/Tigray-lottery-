'use strict';
(()=>{
 const token=location.hash.slice(1);
 history.replaceState(null,'',location.pathname);
 if(!/^[A-Za-z0-9_-]{43}$/.test(token))return;
 const form=document.getElementById('setup'),message=document.getElementById('message');
 form.hidden=false;message.textContent='';
 form.onsubmit=async event=>{
  event.preventDefault();
  const password=document.getElementById('first').value;
  if(password.trim()!==password||new TextEncoder().encode(password).length>256){
   message.textContent='Use a shorter password without leading or trailing spaces.';return;
  }
  if(password!==document.getElementById('second').value){message.textContent='The passwords do not match.';return}
  form.hidden=true;form.reset();message.textContent='Saving…';
  try{
   const response=await fetch('/api/admin/approvals',{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
     headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'dm4-invitation',token,password})});
   if(response.ok&&(await response.json()).ok){
    message.textContent='Email verified and password saved. Ask the General Manager to confirm your invitation before signing in.';return;
   }
  }catch{}
  message.textContent='Setup could not be confirmed. The invitation may be expired or already used. Contact your General Manager. Do not share your link or password.';
 };
})();
