'use strict';
const $=id=>document.getElementById(id);
async function action(mode){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  const ch=({'https://web.whatsapp.com':'whatsapp','https://web.imo.im':'imo'})[new URL(tab.url).origin];
  if(!ch)throw Error('Open the dedicated WhatsApp Web or imo Web tab.');
  const code=$('code').value.trim();
  if(mode==='bind'&&(!$('approve').checked||!/^[a-f0-9]{16}$/.test(code)))throw Error('Confirm the account and code.');
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:async(mode,ch,code)=>{
    const api=globalThis.yoasDm4;
    if(mode==='stop')return api.stop();
    if(mode==='status')return api.status();
    return api.bind(ch,ch==='imo'?'I-TEST':'W-TEST',code);
  },args:[mode,ch,code]});
  $('status').textContent=result;$('code').value='';
}
const run=mode=>action(mode).catch(e=>$('status').textContent=e.message);
$('bind').onclick=()=>run('bind');$('stop').onclick=()=>run('stop');void run('status');
