import assert from 'node:assert/strict';
import {identifier,remember} from '../admin/js/dm4-login.mjs';
const map=new Map(),storage=()=>({setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)});
for(const n of ['Admin','Telegram','WhatsApp','imo']){
 const user={email:n+'@example.invalid',tenantId:'test',emailVerified:true};
 assert.throws(()=>identifier(n,'test',storage));
 assert.equal(identifier(user.email,'test',storage),user.email);
 assert.equal(remember({...user,emailVerified:false},n.toLowerCase(),'test',storage),false);
 assert.equal(remember(user,n.toLowerCase(),'other',storage),false);
 assert.equal(remember(user,n.toLowerCase(),'test',storage),true);
 assert.equal(identifier(' '+n.toUpperCase()+' ','test',storage),user.email);
 assert.throws(()=>identifier(n,'other',storage));
 assert.throws(()=>identifier(n,'test',()=>{throw Error()}));
}
assert.equal(map.size,4);
assert.throws(()=>identifier('support','test',storage));
console.log('PASS four usernames, tenant isolation, email fallback, unverified and blocked storage');
