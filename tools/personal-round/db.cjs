'use strict';
// SQLite counterpart to the RC2 transaction interface. No Firestore client.
const {DatabaseSync}=require('node:sqlite');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {device}=require('./app/device.cjs');
const ID='YOAS-Test-Round-4';
const assert=(v,msg='Request refused')=>{if(!v)throw Error(msg);};
function open(root,mode){
  assert(['practice','personal'].includes(mode));
  const dir=path.join(root,mode),file=path.join(dir,'orders.sqlite');
  const isNew=!fs.existsSync(file);
  const key=crypto.hkdfSync('sha256',device(dir,isNew),mode,ID,32);
  const h=s=>crypto.createHmac('sha256',key).update(s).digest('hex');
  const sql=new DatabaseSync(file);
  sql.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA trusted_schema=OFF;'+
    'CREATE TABLE IF NOT EXISTS docs(c TEXT,id TEXT,data BLOB,ft TEXT,PRIMARY KEY(c,id));'+
    'CREATE INDEX IF NOT EXISTS references_by_hash ON docs(c,ft);');
  const put=sql.prepare('INSERT INTO docs VALUES(?,?,?,?) ON CONFLICT(c,id) DO UPDATE SET data=excluded.data,ft=excluded.ft');
  const ins=sql.prepare('INSERT INTO docs VALUES(?,?,?,?)');
  const select=sql.prepare('SELECT data FROM docs WHERE c=? AND id=?');
  const del=sql.prepare('DELETE FROM docs WHERE c=? AND id=?');
  const has=sql.prepare("SELECT 1 FROM docs WHERE c='ticketRequests' AND ft=? LIMIT 1");
  const unpack=(c,id,b)=>{
    const d=crypto.createDecipheriv('aes-256-gcm',key,b.slice(0,12));
    d.setAAD(Buffer.from(JSON.stringify([ID,mode,c,id])));
    d.setAuthTag(b.slice(12,28));
    return JSON.parse(Buffer.concat([d.update(b.slice(28)),d.final()]),(k,v)=>
      typeof v==='string'&&['createdAt','updatedAt'].includes(k)?
      {toMillis:()=>Date.parse(v),toJSON:()=>v}:v);
  };
  function save(stmt,{c,id},v){
    const iv=crypto.randomBytes(12),a=crypto.createCipheriv('aes-256-gcm',key,iv);
    a.setAAD(Buffer.from(JSON.stringify([ID,mode,c,id])));
    const buf=Buffer.concat([a.update(JSON.stringify(v)),a.final()]);
    stmt.run(c,id,Buffer.concat([iv,a.getAuthTag(),buf]),v.reference?h(v.reference):null);
  }
  const read=({c,id})=>{const r=select.get(c,id);if(r)return unpack(c,id,r.data);};
  const tx={
    get(d){if(d.query)return {empty:!has.get(h(d.query))};
      const v=read(d);return {ref:d,data:()=>v,exists:v!==undefined};},
    getAll(...a){return a.map(tx.get);},
    create:(d,v)=>save(ins,d,v),set:(d,v)=>save(put,d,v),
    update(d,v){const old=read(d);assert(old);save(put,d,{...old,...v});},
    delete:({c,id})=>del.run(c,id)
  };
  const doc=(c,id=crypto.randomUUID())=>({c,id,get(){return tx.get(this);}});
  const db={
    collection:c=>({doc:id=>doc(c,id),where:(f,op,v)=>{
      assert(c==='ticketRequests'&&f==='reference'&&op==='=='&&v);
      return {limit:()=>({query:v})};
    }}),
    async runTransaction(fn){
      sql.exec('BEGIN IMMEDIATE');
      try{const result=await fn(tx);sql.exec('COMMIT');return result;}
      catch(e){sql.exec('ROLLBACK');throw e;}
    },
    doc,read:(c,id)=>read(doc(c,id)),write:(c,id,v)=>save(put,doc(c,id),v),remove:(c,id)=>del.run(c,id),
    list(c){return sql.prepare('SELECT id,data FROM docs WHERE c=? ORDER BY rowid').all(c)
      .map(r=>({...unpack(c,r.id,r.data),id:r.id}));},
    close:()=>sql.close(),h
  };
  if(isNew)db.write('settings','identity',{mode,ID});
  const identity=db.read('settings','identity');
  assert(identity?.mode===mode&&identity.ID===ID,'Unrecognized local data');
  return db;
}
module.exports={open,assert,ID};
