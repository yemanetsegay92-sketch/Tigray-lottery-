'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');

const source=readFileSync(join(__dirname,'../index.js'),'utf8');

async function exerciseRecovery(defaultAlreadyInitialized){
 const defaultApp={name:'[DEFAULT]'};
 const apps=[{name:'named-firebase-app'}];
 if(defaultAlreadyInitialized)apps.push(defaultApp);
 const db={},auth={},job={};
 let initializations=0,deliveries=0;
 const deps={
  'firebase-functions/v2/firestore':{onDocumentCreated:(_options,handler)=>handler},
  'firebase-functions/params':{defineSecret:()=>({}),defineString:()=>({})},
  'firebase-functions/v2/identity':{beforeEmailSent:()=>{}},
  'firebase-admin/app':{getApps:()=>apps,initializeApp:()=>{
   assert.equal(apps.some(app=>app.name==='[DEFAULT]'),false);
   initializations++;apps.push(defaultApp);return defaultApp;
  }},
  'firebase-admin/auth':{getAuth:app=>{assert.equal(app,defaultApp);return auth;}},
  'firebase-admin/firestore':{getFirestore:app=>{assert.equal(app,defaultApp);return db;}},
  'firebase-functions/logger':{},'./dispatch':{},'./admin-recovery-policy':{},
  './customer-password-recovery':{COLLECTION:'fixture',deliverCustomerRecovery:async(database,ref,{getDefaultAuth})=>{
   assert.equal(database,db);assert.equal(ref,job);assert.equal(getDefaultAuth(),auth);deliveries++;
  }}
 };
 const exports={};
 runInNewContext(source,{exports,require:specifier=>{
  assert.ok(Object.hasOwn(deps,specifier));return deps[specifier];
 }});
 await exports.deliverCustomerPasswordRecovery({data:{ref:job}});
 assert.equal(deliveries,1);
 assert.equal(initializations,defaultAlreadyInitialized?0:1);
}

test('recovery worker initializes the default app when only a named app exists',()=>exerciseRecovery(false));
test('recovery worker reuses the default app even when a named app is listed first',()=>exerciseRecovery(true));
