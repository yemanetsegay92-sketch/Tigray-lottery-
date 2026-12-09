'use strict';

const {test,expect}=require('@playwright/test');
const {assertLocalEmulatorEnvironment}=require('../../lib/local-emulator-guard');

const tenant='synthetic-admin-tenant';
const replacedCode='642895';
const currentCode='046123';
const localOrigin='http://127.0.0.1:4174';

async function useSyntheticTotp(page,{enrolled=false}={}){
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==localOrigin)return route.abort();
  const module=body=>route.fulfill({contentType:'text/javascript',body});
  if(url.pathname==='/admin/js/firebase-admin-browser.js')return module(`
   export const tenantId=${JSON.stringify(tenant)};
   export const auth={}; export const db={};
  `);
  if(url.pathname==='/__local/firebase-firestore.js')return module(`
   export const doc=(db,name,uid)=>({name,uid});
   export async function getDoc(){return {exists:()=>true,data:()=>({role:'generalAdmin'})};}
  `);
  if(url.pathname==='/__local/firebase-auth.js')return module(`
   let enrolled=${enrolled};
   const currentCode=${JSON.stringify(currentCode)};
   const hint={uid:'replacement-enrollment',displayName:'Authenticator',factorId:'totp'};
   const firstFactorUser={uid:'synthetic-admin',emailVerified:true,tenantId:${JSON.stringify(tenant)},
    getIdTokenResult:async()=>({claims:{firebase:{}}})};
   const authenticated={...firstFactorUser,getIdTokenResult:async()=>({claims:{firebase:{sign_in_second_factor:'totp'}}})};
   const error=code=>Object.assign(new Error(code),{code});
   export const browserSessionPersistence={};
   export function onAuthStateChanged(auth,listener){if(enrolled)queueMicrotask(()=>listener(authenticated));}
   export async function setPersistence(){}
   export async function signOut(){}
   export async function sendEmailVerification(){throw new Error('Unexpected verification email');}
   export async function updatePassword(){throw new Error('Unexpected password change');}
   export async function signInWithEmailAndPassword(){
    if(enrolled)throw error('auth/multi-factor-auth-required');
    return {user:firstFactorUser};
   }
   export function multiFactor(){return {enrolledFactors:enrolled?[hint]:[],getSession:async()=>({}),
    enroll:async assertion=>{
     if(assertion.secret.secretKey!=='SYNTHETIC-TEST-KEY'||assertion.code!==currentCode)throw error('auth/invalid-verification-code');
     enrolled=true;
    }};}
   export const TotpMultiFactorGenerator={FACTOR_ID:'totp',generateSecret:async()=>({secretKey:'SYNTHETIC-TEST-KEY'}),
    assertionForEnrollment:(secret,code)=>({secret,code}),assertionForSignIn:(uid,code)=>({uid,code})};
   export function getMultiFactorResolver(){return {hints:[hint],resolveSignIn:async assertion=>{
    if(assertion.uid!==hint.uid||assertion.code!==currentCode)throw error('auth/invalid-verification-code');
    return {user:authenticated};
   }};}
  `);
  if(url.pathname==='/admin/general.html')return route.fulfill({contentType:'text/html',body:'<h1>Test dashboard</h1>'});
  return route.continue();
 });
}

async function signIn(page){
 await page.getByLabel('Email',{exact:true}).fill('fixture-admin@tigray.test');
 await page.getByLabel('Password',{exact:true}).fill('synthetic-password-only');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

test.beforeAll(()=>assertLocalEmulatorEnvironment());

test('management explains a backup copy without asking Firebase to reveal or replace the existing key',async({page})=>{
 await useSyntheticTotp(page,{enrolled:true});
 await page.goto('/admin/login.html?manage-mfa=1');
 await page.getByText('How to make and test a backup copy').click();
 await expect(page.getByText(/A copy uses the same enrollment; do not generate a new key/)).toBeVisible();
 await expect(page.getByText(/replace the enrollment on both devices/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Enroll separate authenticator'})).toBeVisible();
 await expect(page.getByLabel('Authenticator code')).toHaveCount(0);
 await expect(page.getByText('SYNTHETIC-TEST-KEY')).toHaveCount(0);
});

test('supervised replacement rejects the old code and accepts the new enrollment after a fresh sign-in',async({page})=>{
 await useSyntheticTotp(page);
 await page.goto('/admin/login.html');
 await signIn(page);
 await page.getByRole('button',{name:'Set up authenticator'}).click();
 await expect(page.getByText(/import the same entry on a separate trusted device/)).toBeVisible();
 const input=page.getByLabel('Authenticator code');
 const verify=page.getByRole('button',{name:'Verify code'});
 await input.fill(replacedCode);
 await verify.click();
 await expect(page.getByRole('status')).toContainText('Check automatic device time');
 await expect(input).toHaveValue('');
 await expect(page).toHaveURL(/login\.html$/);
 await input.fill(currentCode);
 await verify.click();
 await expect(page.getByText(/Authenticator added\. Sign in again/)).toBeVisible();

 await signIn(page);
 await expect(page.getByLabel('Authenticator enrollment')).toHaveValue('replacement-enrollment');
 await input.fill(replacedCode);
 await verify.click();
 await expect(page.getByRole('status')).toContainText('If the authenticator was replaced, start a fresh sign-in.');
 await page.getByRole('button',{name:'Start a fresh sign-in'}).click();
 await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
 await expect(input).toHaveCount(0);
 await signIn(page);
 await input.fill(currentCode);
 await verify.click();
 await expect(page.getByRole('heading',{name:'Test dashboard'})).toBeVisible();
});
