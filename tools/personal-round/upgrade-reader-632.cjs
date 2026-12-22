'use strict';
// Local, approved in-place update. Keep the extension path, ID, permissions,
// browser storage, backend, separate DPAPI workspaces and collector intact.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const home=path.join(process.env.LOCALAPPDATA,'YOAS-Test-Round-4'),dest=path.join(home,'program');
const built=path.resolve(__dirname,'../../test-artifacts/personal-kit');
const backup=path.join(home,'reader-backup-631');
const read=(dir,name)=>fs.readFileSync(path.join(dir,name));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const pin={'reader/manifest.json':'89312357cb470327df2d91c90cfd787aab670fb01ded7cc8cf79f3a25d0b22db',
 'reader/telegram.js':'84b194e1cc27ecd2420c6897df42268b40e1cf40bdbc576ef4f60aabf4a32a15'};
const sums='SHA256SUMS.txt',base=read(dest,sums);
const {verify}=require(path.join(dest,'launch.cjs'));
verify(dest);
assert.equal(hash(base),'63b6cbcf488bfe8e503fcd83cb64c74642d3be637e5d8fc590fbe53441b07b91');
const manifest='reader/manifest.json';
assert.deepEqual(JSON.parse(read(built,manifest)),{...JSON.parse(read(dest,manifest)),version:'6.3.2'});
const next={};
let list=base.toString();
for(const [name,pinned] of Object.entries(pin)){
 const data=read(built,name);assert.equal(hash(data),pinned);
 const old=hash(read(dest,name))+'  '+name;assert.equal(list.split(old).length,2);
 list=list.replace(old,pinned+'  '+name);next[name]=data;
}
next[sums]=Buffer.from(list);
if(process.argv[2]==='--apply'){
 assert(!fs.existsSync(backup));
 fs.mkdirSync(path.join(backup,'reader'),{recursive:true});
 const write=(name,data)=>{
   const dst=path.join(dest,name);fs.writeFileSync(dst+'.next',data,{flag:'wx',flush:true});
   fs.renameSync(dst+'.next',dst);
 };
 for(const name in next)fs.copyFileSync(path.join(dest,name),path.join(backup,name),fs.constants.COPYFILE_EXCL);
 const applied=[];
 try{
   for(const [name,data] of Object.entries(next)){write(name,data);applied.push(name);}
   verify(dest);
 }catch(e){
   for(const name of applied)write(name,read(backup,name));
   throw e;
 }
 console.log('Personal reader 6.3.2 installed. Prior files saved for rollback.');
}else console.log('Preflight passed. Install requires --apply.');
