'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const hash=v=>crypto.createHash('sha256').update('YOAS local history | '+v).digest();
const file=root=>path.join(root,'history-admin.json');
function provision(root){
  if(fs.existsSync(file(root)))return;
  const key=crypto.randomBytes(12).toString('hex');
  const uid=os.hostname()+'\\'+os.userInfo().username;
  fs.writeFileSync(file(root),JSON.stringify({uid,hash:hash(key).toString('hex')}),{flag:'wx',flush:true});
  console.log('\nLOCAL TEST ADMINISTRATOR ONLY. Save this private code now. It is displayed once.\n'+key+
    '\nDo not share this code or take a screenshot. The normal Start button opens as employee.\n');
}
function scope(root){
  const sessions=new Map();
  let attempts=0,until=0;
  function unlock(token,code){
    const now=Date.now();if(now<until)return false;
    const data=JSON.parse(fs.readFileSync(file(root),'utf8'));
    if(typeof code!=='string'||!/^[0-9a-f]{24}$/.test(code)||!crypto.timingSafeEqual(hash(code),Buffer.from(data.hash,'hex'))){
      if(++attempts>=5){until=now+60000;attempts=0;}return false;
    }
    attempts=0;sessions.set(token,{uid:data.uid,until:now+600000});return true;
  }
  function actor(token){
    const a=sessions.get(token);
    if(a?.until>Date.now())return {uid:a.uid};
    sessions.delete(token);return null;
  }
  return {unlock,actor,lock:t=>sessions.delete(t)};
}
module.exports={provision,scope};
