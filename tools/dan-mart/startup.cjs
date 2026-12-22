'use strict';
// Use a current-user Startup entry only on explicit operator action. No
// administrator rights, policy changes, registry edits or scheduled tasks.
const fs=require('node:fs'),path=require('node:path');
const name='YOAS Dan Mart Round 4.cmd';
function configure(mode,root,folder,station){
  const entry=path.join(folder,name);
  if(!path.isAbsolute(root)||!fs.statSync(folder).isDirectory())throw Error('Startup folder unavailable');
  const target=path.join(root,'Start.cmd');
  if(!fs.existsSync(target)||/[^\x20-\x7e]|[%!"]/.test(target))throw Error('Use a fixed ASCII installation path without %, ! or quotes.');
  const payload='@echo off\r\n"'+target+'"\r\n';
  const exists=fs.existsSync(entry);
  if(exists&&(!fs.lstatSync(entry).isFile()||fs.readFileSync(entry,'utf8')!==payload))
    throw Error('A different installation owns this entry.');
  if(mode==='Check')return exists?'Sign-in startup enabled':'Sign-in startup disabled';
  if(mode==='Disable'){
    if(exists)fs.unlinkSync(entry);
    return 'Startup disabled. Stop the running relay separately.';
  }
  if(mode!=='Enable')throw Error('Invalid startup option');
  const config=JSON.parse(fs.readFileSync(station,'utf8').replace(/^\uFEFF/,''));
  if(config.authorized!==true||config.lotteryId!=='dan-mart-round-4'||!/^pc[1-4]$/.test(config.id))
    throw Error('Station not authorized');
  if(!exists)fs.writeFileSync(entry,payload,{flag:'wx',flush:true});
  return 'Enabled at Windows sign-in for this user. Pair each authorized tab after startup.';
}
if(require.main===module)console.log(configure(process.argv[2],path.resolve(__dirname,'..'),
  path.join(process.env.APPDATA,'Microsoft','Windows','Start Menu','Programs','Startup'),
  path.join(process.env.LOCALAPPDATA,'YOAS-Dan-Mart-4','station.json')));
module.exports={configure};
