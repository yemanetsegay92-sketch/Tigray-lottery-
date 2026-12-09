import { auth, db, tenantId } from './firebase-admin-browser.js';
import { signInWithEmailAndPassword, onAuthStateChanged, setPersistence, browserSessionPersistence, signOut,
 getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator, sendEmailVerification, updatePassword } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
const $=id=>document.getElementById(id);
const form=$('loginForm'),msg=$('message');
const manageMfa=new URLSearchParams(location.search).get('manage-mfa')==='1';
let submitting=false;
function action(label,run){
  const button=document.createElement('button');
  button.type='button';button.textContent=label;
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try{await run();}catch(error){msg.textContent=error.message||'Authentication failed.';}
    finally{button.disabled=false;}
  });
  return button;
}
function codePrompt(text,verify,select){
  msg.textContent=text;
  const input=document.createElement('input');
  input.type='text';input.inputMode='numeric';input.autocomplete='one-time-code';input.maxLength=6;
  input.setAttribute('aria-label','Authenticator code');
  const notice=document.createElement('p');notice.setAttribute('role','status');
  if(select)msg.append(select);
  msg.append(input,action('Verify code',async()=>{
    if(!/^\d{6}$/.test(input.value)){notice.textContent='Enter the six-digit authenticator code.';return;}
    try{await verify(input.value);}
    catch{notice.textContent='Code not accepted. Try a fresh code or sign in again.';}
  }),notice);
  input.focus();
}
async function enroll(user,backup){
  const factors=multiFactor(user);
  const secret=await TotpMultiFactorGenerator.generateSecret(await factors.getSession());
  codePrompt('Add this key to your authenticator app, then verify its code: '+secret.secretKey,async code=>{
    await factors.enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret,code),backup?'Backup authenticator':'Authenticator');
    await signOut(auth);
    form.hidden=false;
    msg.textContent='Authenticator added. Sign in again with your password and an authenticator code.';
  });
}
function changePassword(user){
  msg.textContent='Choose a new password with at least 16 characters.';
  const password=document.createElement('input');
  password.type='password';password.autocomplete='new-password';password.maxLength=128;
  password.setAttribute('aria-label','New administrator password');
  const notice=document.createElement('p');notice.setAttribute('role','status');
  msg.append(password,action('Change password',async()=>{
    const value=password.value;password.value='';
    if(value.length<16){notice.textContent='Use at least 16 characters.';return;}
    try{await updatePassword(user,value);await signOut(auth);form.hidden=false;msg.textContent='Password changed. Sign in again with your authenticator.';}
    catch{notice.textContent='Password was not changed. Sign in again with your authenticator and retry.';}
  }),notice);
  password.focus();
}
async function routeUser(u){
  if(tenantId&&u.tenantId!==tenantId){await signOut(auth);throw new Error('Sign in to the administrator tenant.');}
  if(tenantId&&(await u.getIdTokenResult()).claims.firebase?.sign_in_second_factor!=='totp'){
    if(multiFactor(u).enrolledFactors.length){await signOut(auth);throw new Error('Sign in again with your authenticator.');}
    form.hidden=true;
    msg.textContent=u.emailVerified?'Enroll your authenticator to continue.':'Verify your administrator email, then sign in again.';
    msg.append(action(u.emailVerified?'Set up authenticator':'Send verification email',async()=>{
      if(u.emailVerified)return enroll(u,false);
      await sendEmailVerification(u);await signOut(auth);form.hidden=false;
      msg.textContent='Verification email sent. Sign in after verifying your email.';
    }),action('Cancel',async()=>{await signOut(auth);form.hidden=false;msg.textContent='';}));
    return;
  }
  const snap=await getDoc(doc(db,'users',u.uid));
  if(!snap.exists()) throw new Error('Your Firebase account has no admin profile yet.');
  const p=snap.data();
  if(!['generalAdmin','lotteryAdmin'].includes(p.role))throw new Error('This account is not assigned an admin role.');
  const destination=p.role==='generalAdmin'?'general.html':'lottery.html';
  if(!tenantId||!manageMfa){location.href=destination;return;}
  form.hidden=true;
  msg.textContent='Add an authenticator kept on a separate device for recovery.';
  msg.append(action('Add backup authenticator',()=>enroll(u,true)),action('Change password',()=>changePassword(u)),
    action('Back to dashboard',()=>{location.href=destination;}));
}
function challenge(error){
  const resolver=getMultiFactorResolver(auth,error);
  const factors=resolver.hints.filter(hint=>hint.factorId===TotpMultiFactorGenerator.FACTOR_ID);
  if(!factors.length){msg.textContent='No authenticator is available. Contact your administrator recovery team.';return;}
  const select=document.createElement('select');select.setAttribute('aria-label','Authenticator device');
  factors.forEach((hint,index)=>select.add(new Option(hint.displayName||`Authenticator ${index+1}`,hint.uid)));
  codePrompt('Enter the code from your primary or backup authenticator.',async code=>{
    submitting=true;
    try{
      const credential=await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(select.value,code));
      await routeUser(credential.user);
    }finally{submitting=false;}
  },select);
}
onAuthStateChanged(auth,user=>{
  if(user&&!submitting)routeUser(user).catch(error=>{msg.textContent=error.message;});
});
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(submitting)return;
  submitting=true;msg.textContent='Signing in…';
  try{
    await setPersistence(auth,browserSessionPersistence);
    const credential=await signInWithEmailAndPassword(auth,$('email').value.trim(),$('password').value);
    await routeUser(credential.user);
  }catch(error){
    if(tenantId&&error.code==='auth/multi-factor-auth-required')challenge(error);
    else msg.textContent=error.code==='auth/invalid-credential'?'Incorrect email or password.':error.message;
  }finally{submitting=false;}
});
