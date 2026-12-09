import {auth as legacyAuth,db as legacyDb,createSecondaryAuth} from '../../firebase.js';
import {initializeApp,getApp} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js';
import {getFirestore} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import {getAuth} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';

const response=await fetch('/api/admin/approvals?adminAuth=1',{cache:'no-store'});
const policy=await response.json();
if(!response.ok||!policy.ok||!(policy.tenantId===null||(typeof policy.tenantId==='string'&&/^[A-Za-z0-9-]{1,128}$/.test(policy.tenantId))))
 throw new Error('Administrator authentication is unavailable.');
export const tenantId=policy.tenantId;
const app=tenantId?initializeApp(getApp().options,'administrator-'+tenantId):null;
export const auth=app?getAuth(app):legacyAuth;
export const db=app?getFirestore(app):legacyDb;
if(tenantId)auth.tenantId=tenantId;
export {createSecondaryAuth};
