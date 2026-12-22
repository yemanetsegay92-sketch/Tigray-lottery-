'use strict';
// Owner deployment step only. Never overwrite an existing object or change permissions.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {hash,size}=require('../../lib/dan-mart/installer.json');
async function main(){
 const data=fs.readFileSync(process.argv[2]);
 assert.equal(data.length,size);assert.equal(crypto.createHash('sha256').update(data).digest('hex'),hash);
 if(process.argv[3]!=='--publish-approved'){console.log('Verified installer locally');return}
 const app=require('firebase-admin/app').initializeApp({projectId:'tigiray-lottery'});
 const file=require('firebase-admin/storage').getStorage(app).bucket('tigiray-lottery.firebasestorage.app').file('dm4-installers/'+hash+'.zip');
 await file.save(data,{preconditionOpts:{ifGenerationMatch:0},validation:'crc32c',metadata:{
  contentType:'application/zip',cacheControl:'private, no-store',contentDisposition:'attachment; filename="Dan-Mart-Round-4.zip"',metadata:{sha256:hash}}});
 const [download]=await file.download();
 assert.equal(crypto.createHash('sha256').update(download).digest('hex'),hash);
 console.log('Verified private installer object');
}
main().catch(()=>{console.error('Installer was not verified. Check permissions or existing generation.');process.exitCode=1});
