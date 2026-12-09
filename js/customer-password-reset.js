const fragment=new URLSearchParams(location.hash.slice(1));
let token=fragment.getAll('token').length===1?fragment.get('token'):'';
history.replaceState(null,'',location.pathname);

const form=document.getElementById('reset-form');
const status=document.getElementById('reset-status');
const passwordField=document.getElementById('new-password');
const confirmation=document.getElementById('confirm-password');
const button=form.querySelector('button');
const invalid='This reset link is invalid or expired. Request a new link or contact support.';
if(/^[A-Za-z0-9_-]{43}$/.test(token)){
 form.hidden=false;
 status.textContent='Choose a new password for your customer account.';
}else{
 token='';
 status.textContent=invalid;
}

form.addEventListener('submit',async event=>{
 event.preventDefault();
 if(!token||button.disabled)return;
 const password=passwordField.value;
 if(password!==confirmation.value){status.textContent='The passwords do not match.';return;}
 if(new TextEncoder().encode(password).length>256){status.textContent='Choose a shorter password.';return;}
 form.reset();
 button.disabled=true;
 status.textContent='Resetting your password…';
 try{
  const response=await fetch('/api/customer/create-request',{method:'POST',cache:'no-store',credentials:'omit',
   headers:{'content-type':'application/json'},body:JSON.stringify({action:'customer-password-redeem',token,password})});
  if(response.ok){
   token='';form.hidden=true;status.textContent='Password reset. Sign in with your new password.';
  }else if(response.status===400){
   token='';form.hidden=true;status.textContent=invalid;
  }else{
   status.textContent='Password recovery is temporarily unavailable. Try again later.';
  }
 }catch{
  status.textContent='Password recovery is temporarily unavailable. Try again later.';
 }finally{button.disabled=false;}
});
