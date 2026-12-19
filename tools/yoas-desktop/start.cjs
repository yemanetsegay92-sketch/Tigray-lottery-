'use strict';
const {createServer}=require('node:net');
const {spawn}=require('node:child_process');
const {hash}=require('./app/inbox.cjs');
const {createStore,checkpoint}=require('./app/store.cjs');
const {makeServer}=require('./app/server.cjs');
const {controller,channel}=require('./app/sync.cjs');
const {device}=require('./app/device.cjs');

async function start(){
  const pairing=process.argv.includes('--pair');
  const root=process.env.LOCALAPPDATA;
  const credential=device(root,pairing);
  if(pairing) {
    console.log('Device fingerprint for YOAS_DEVICE_SHA256\n'+hash(credential));
    return;
  }
  const lock=createServer(socket=>socket.destroy());
  await new Promise((resolve,reject)=>{
    lock.once('error',reject);
    lock.listen('\\\\.\\pipe\\yoas-desk-'+hash(credential).slice(0,24),resolve);
  });
  const store=createStore(checkpoint(root,credential));
  // Explicit opt-in on a separately installed build. The server must also
  // authorize this chat, time window, deployment and paired device.
  const bridge=process.argv.includes('--submit-test-222')?
    require('./app/submission.cjs').submission(credential):undefined;
  const sync=controller({store,call:channel(credential),bridge});
  const server=makeServer(store,sync);
  const url=await server.start();
  sync.set(store.data.running);
  const stop=()=>{sync.shutdown();server.stop();lock.close();};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  console.log('Keep this window open to synchronize. Private local dashboard\n'+url);
  if(!process.argv.includes('--no-browser')){
    const browser=spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'});
    browser.on('error',()=>console.log('Open the private dashboard link above.'));
    browser.unref();
  }
}
start().catch(()=>{
  console.error('Unable to start. Check pairing, Windows profile, disk space and other running copies. See README.md.');
  process.exit(1);
});
