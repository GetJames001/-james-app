'use strict';
// A bounded, same-origin status check. Never submits a Send, Resume, or
// authorization control. A fresh visit page grants a fresh small check budget.
// No timer or external service runs after the browser leaves the page.
function checkConfirmation(){
 const marker=document.querySelector('[data-confirm-status]');
 if(!marker)return;
 const status=document.querySelector('[data-confirm-message]');
 let rev=marker.dataset.confirmStatus,stopped=false;
 const path=marker.dataset.confirmPath||location.pathname;
 if(!/^\/crm\/(visit|email)\/[a-f0-9-]{36}$/.test(path))return;
 const delays=[1500,4000,10000];
 let timer,paused=false;
 const stop=()=>{stopped=true;clearTimeout(timer);};
 window.addEventListener('pagehide',stop,{once:true});
 document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'&&paused&&!stopped){paused=false;check();}
 });
 async function check(){
  if(stopped)return;
  if(document.visibilityState==='hidden'){paused=true;return;}
  if(status)status.textContent='Checking email confirmation…';
  try{
   const r=await fetch(path,{method:'POST',credentials:'same-origin',body:new URLSearchParams({cmd:'confirm-status',rev})});
   if(stopped)return;
   if(r.status===409||r.status===422){if(status)status.textContent='Check the latest saved visit.';return;}
   if(!r.ok||(r.headers.get('content-type')||'').split(';')[0]!=='application/json')throw Error();
   const result=await r.json();
   if(typeof result.rev!=='string'||typeof result.refresh!=='boolean')throw Error();
   rev=result.rev;
   if(!marker.dataset.confirmPath)for(const input of document.querySelectorAll('input[name="rev"]'))input.value=rev;
   if(result.refresh){location.reload();return;}
  }catch{if(status)status.textContent='Email confirmation is still pending.';return;}
  if(delays.length)timer=setTimeout(check,delays.shift());
  else if(status)status.textContent='Email confirmation is still pending. James will check again when reopened.';
 }
 timer=setTimeout(check,delays.shift());
}
const script=()=> '('+checkConfirmation.toString()+')();';
module.exports={script,checkConfirmation};
