'use strict';
if(location.href==='https://www.tigraylottery.com/admin/dan-mart?operator=1'&&window.top===window){
 window.addEventListener('message',async e=>{
  if(e.origin!==location.origin||e.source!==window||e.data?.type!=='dm4-request')return;
  const {id,payload}=e.data;let result;
  try{result=await chrome.runtime.sendMessage(payload)}catch{}
  window.postMessage({type:'dm4-answer',id,result},location.origin);
 });
}