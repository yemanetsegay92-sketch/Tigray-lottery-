'use strict';
// Assemble from the reviewed collector output of usb.cjs. No Chrome profile data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=path.resolve(process.argv[2]),dest=path.resolve(process.argv[3]);
const read=name=>fs.readFileSync(path.join(source,name),'utf8');
const write=(name,text)=>fs.writeFileSync(path.join(dest,name),text);
const m=JSON.parse(read('manifest.json')),origin='https://www.tigraylottery.com';
assert.equal(m.version,'0.3.6');assert(!fs.existsSync(dest));
fs.mkdirSync(dest);
for(const name of ['bank.js','dashboard.html','dashboard.js','ledger.js','match.js','monitor.js','offscreen.html','offscreen.js','parser.js','popup.js','receipt.js','store.js','ui.css','vendor'])
 fs.cpSync(path.join(source,name),path.join(dest,name),{recursive:true});
m.name=m.action.default_title='YOAS · Dan Mart Online · CBE';
m.version='0.3.7';m.host_permissions.push(origin+'/*');
m.content_security_policy.extension_pages=m.content_security_policy.extension_pages.replace('http://127.0.0.1:49749',origin);
write('manifest.json',JSON.stringify(m,null,2));
write('popup.html',read('popup.html').replace('Dan Mart 4 · optional','Dan Mart Online · new credits only').replace('Verify the receiving account. New credits only.','Only pair your designated account. Credit references, sender, bank, amount and verification details sync to the private ledger.').replace('Local station code','Online collector code').replaceAll('0.3.6','0.3.7'));
const src=fs.readFileSync(path.join(__dirname,'collector.js'),'utf8').replaceAll('\r\n','\n');
const js=src.slice(src.indexOf('(()=>{'))
 .replace('http://127.0.0.1:49749/reader',origin+'/api/admin/approvals')
 .replace('JSON.stringify(m)','JSON.stringify({action:"danmart-online",collector:true,lotteryId:m.lotteryId,payload:m})')
 .replace('const reg={accountHash', 'if(!/^[TF][A-F0-9]{32}$/.test(code))throw Error("Invalid code");\n    const reg={lotteryId:code[0]==="T"?"danmart-test":"danmart",accountHash')
 .replace("op:'bind',code","op:'bind',code:code.slice(1)")
 .replace("hash(account+'|'+route)","hash(reg.lotteryId+'|'+account+'|'+route)")
 .replace("hash(data.account+'|'+data.route)","hash(dmSession.lotteryId+'|'+data.account+'|'+data.route)")
 .replace("const {dmSession,live}=await chrome.storage.session.get(['dmSession','live']);","const {dmSession}=await chrome.storage.local.get('dmSession');const {live}=await chrome.storage.session.get('live');")
 .replaceAll("chrome.storage.session.get('dmSession')","chrome.storage.local.get('dmSession')")
 .replace("chrome.storage.session.remove('dmSession')","chrome.storage.local.remove('dmSession')")
 .replace('chrome.storage.session.set({dmSession','chrome.storage.local.set({dmSession')
 .replace("if(area==='session'&&changes.dmSession","if(area==='local'&&changes.dmSession")
 .replace("const internal=r.internal||!r.ft;","const internal=true;")
 .replace("const record={op:'credit',","const record={op:'credit',senderName:r.sender||'',senderBank:r.bank||'',")
 .replace("const mark='dm_'+event","const mark='dm_'+dmSession.lotteryId+'_'+event")
 .replace("r.duplicateOf&&!r.internal","r.duplicateOf&&!r.internal")
 .replace("if(busy)return;","if(busy){dirty=true;return}").replace('let busy=false','let busy=false,dirty=false')
 .replace('finally{busy=false;}','finally{busy=false;if(dirty){dirty=false;void publish()}}');
assert(!js.includes('127.0.0.1')&&js.includes('lotteryId:m.lotteryId')&&js.includes('senderName:r.sender')&&js.includes("chrome.storage.local.set({dmSession"));
write('collector.js',"'use strict';\n"+js);
