'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {fresh, now, hash, expire, TTL} = require('./inbox.cjs');

// The random per-device credential stays protected by Windows DPAPI when at rest.
function checkpoint(root,credential) {
  const name = hash('yoas-intake-v1:'+credential).slice(0,32);
  const dir = path.join(root,'YOAS-Desk','unattended');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const file = path.join(dir,name+'.sealed');
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if (entry.isFile() && /^[a-f0-9]{32}\.sealed(?:\.tmp)?$/.test(entry.name)) {
      const candidate=path.join(dir,entry.name);
      if (candidate===file+'.tmp' || (candidate!==file && fs.statSync(candidate).mtimeMs < Date.now()-TTL*1000))
        fs.unlinkSync(candidate);
    }
  }
  const key = crypto.hkdfSync('sha256',credential,name,'YOAS inbox snapshot v1',32);
  function load() {
    if (!fs.existsSync(file)) return fresh();
    const b = fs.readFileSync(file);
    const decipher = crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
    decipher.setAuthTag(b.subarray(12,28));
    const data = JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]));
    expire(data);
    data.since = Math.max(data.since,now()-TTL);
    return data;
  }
  function save(data) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
    const temp = file+'.tmp';
    fs.writeFileSync(temp,Buffer.concat([iv,cipher.getAuthTag(),encrypted]),{mode:0o600,flush:true});
    fs.renameSync(temp,file);
  }
  return {load,save,file};
}

function createStore(disk) {
  const store = {
    data:disk ? disk.load() : fresh(0),
    status:disk ? 'starting' : 'offline', revision:0, failed:false,
    connection(value) {
      if (store.status !== value) { store.status=value; store.revision++; }
    },
    commit(fn) {
      if (store.failed) throw Error('Storage unavailable');
      fn();
      store.revision++;
      try { disk?.save(store.data); }
      catch {
        store.failed=true;
        try {store.data=disk.load();} catch {store.data=fresh();}
        store.connection('storage');
        throw Error('Storage unavailable');
      }
    },
    clear() {
      const old = store.data;
      store.commit(() => {
        store.data=fresh(now()+1);
        store.data.running=old.running;
        store.data.seen=old.seen;
        store.data.fingerprints=old.fingerprints;
      });
    }
  };
  if (disk) disk.save(store.data);
  return store;
}
module.exports={checkpoint,createStore};
