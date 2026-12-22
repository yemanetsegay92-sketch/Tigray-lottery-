'use strict';
const fs=require('node:fs'),path=require('node:path');
module.exports=({put,sub,ours,rc2})=>{
  const get=n=>fs.readFileSync(path.join(rc2,'reader',n),'utf8').replace(/\r\n/g,'\n');
  const manifest=JSON.parse(get('manifest.json'));
  manifest.version='6.3.2';manifest.name='YOAS · Personal Round 4';
  manifest.description='Local test reader for an approved direct chat. No Send action.';
  manifest.action.default_title='Personal test • direct chat';
  put('reader/manifest.json',JSON.stringify(manifest,null,2));
  const origin=s=>sub(s,"'https://web.imo.im':'imo'","'https://web.imo.im':'imo','https://web.telegram.org':'telegram'");
  let worker=origin(get('worker.js')).replace('49749','49751');
  worker=sub(worker,"'claim','appeared'","'draft','appeared'").replace('YOAS 6 ·','YOAS Test ·');
  put('reader/worker.js',worker);
  const custom=s=>s.replaceAll('yoasDm4','yoasPersonal');
  let api=custom(origin(get('pair.js'))).replace('WhatsApp Web or imo Web','WhatsApp Web, Telegram Web K or imo Web');
  api=sub(api,"files:['reader.js']","files:[ch==='telegram'?'telegram.js':'reader.js']");
  api=sub(api,"if(mode==='status')","if(mode==='draft')return api.draft?.()||'Pair the approved chat first';\n    if(mode==='status')");
  put('reader/pair.js',api+"\n$('draft').onclick=()=>run('draft');\n");
  put('reader/pair.html','<!doctype html><meta charset="utf-8"><title>YOAS personal test</title><body style="width:306px;font:15px system-ui"><h3>Personal test · Round 4</h3><label><input type="checkbox" id="approve">I verified this account and the approved direct test chat. Only new messages in this chat.</label><p><input type="password" id="code" placeholder="Test pairing code"></p><button id="bind">Start</button> <button id="stop">Stop</button> <button id="draft">Show selected draft</button><pre style="white-space:pre-wrap" id="status"></pre><small>Review the recipient and text. Select and copy manually. No automated sending.</small><script src="pair.js"></script></body>');
  put('reader/telegram.js',ours('telegram.js'));
  let r=custom(get('reader.js'));
  // Bind consent to the current view. Identical display labels cannot rebind.
  r=sub(r,"  const registration=await send('bind',{code});","  // Bind only after checking the selected conversation.");
  const confirmed="  if(!registration?.paired)return 'Check the worker and request a fresh code';";
  r=sub(r,confirmed,'');
  r=sub(r,"  const same=(a,b)=>",[
    '  const first=describe();',
    "  if(!first)return 'Open the approved direct chat first';",
    "  const registration=await send('bind',{code});",confirmed,
    '  const same=(a,b)=>'
  ].join('\n'));
  r=sub(r,"const api={cancel(){",[
    "const api={async draft(){",
    "    if(!current?.desc?.stable||!current.still())return 'Cannot verify chat identity';",
    "    const view=current,route=await encode(channel+'|'+view.desc.stable);",
    "    const result=await send('draft',{route});",
    "    return view===current&&view.still()&&result?.draft||'No matching draft selected';",
    "  },cancel(){"
  ].join('\n'));
  r=sub(r,'  if(current&&!current.still()){',
    "  if(!same(first,desc))return stop('View changed. Pair the verified direct chat again.');\n   if(current&&!current.still()){");
  r=sub(r,'bind,status:()=>report',"bind,draft:()=>live?.draft(),status:()=>report");
  r=sub(r,"if(!stable)for(const r of rows())if(!baseline.has(r))known.add(r);","// Only new messages on the original chat are eligible.");
  r=sub(r,'  function describe(){',ours('wa-direct.js')+'\n  function describe(){');
  r=sub(r,'const stable=wa?[...ids][0]:',"const stable=wa?([...ids][0]||directNumber(pane,label)):");
  r=sub(r,'return {pane,head,label,stable};','if(wa&&stable===false)return;return {pane,head,label,stable};');
  r=sub(r,"if(wa&&stable&&(!native||!native.startsWith('false_'+stable+'_')))continue;",
    "if(wa&&stable&&!waInbound(r,bubble,photo,native,stable))continue;");
  r=sub(r,'known.add(r);if(seen.has(part.id))continue;',
    'if(wa&&stable&&!waInbound(r,bubble,photo,native,stable))continue;\n     known.add(r);if(seen.has(part.id))continue;');
  r=sub(r,"return 'Chat '+route.slice(0,8)","return (stable?'Chat ':'Review only · chat ')+route.slice(0,8)");
  put('reader/reader.js',r);
};
