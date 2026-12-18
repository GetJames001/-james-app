'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('../customer-database/model.cjs');
const {readFiles}=require('./email-files.cjs');
const {localDay,plus}=require('./field-schedule.cjs');
const err=()=>{throw Error('STALE');};
// Private journal only. No Graph client or provider tokens are available here.
function pendingEmails({scope,get,parse,cas,putOnce,list,load,now,dispatch=null,beforeSend=()=>{}}){
 const prefix=scope+'pending-email:',key=id=>prefix+id;
 const find=id=>parse(key(id));
 function create(s,a){
  const k=key(s.id);
  const initial={id:s.id,rev:'initial-'+s.id,company:s.person.company,contact:s.person.name,visitId:s.id,envelope:a.emailDraft,reason:'Waiting for your approval to send',reminder:a.reminder||null,status:'draft'};
  const existing=find(s.id);
  // The original package must be unchanged; a subsequent draft edit is independent.
  if(existing){if(existing.originalHash!==hash(initial))err();return existing;}
  return putOnce(k,{...initial,originalHash:hash(initial)});
 }
 const all=()=>list(prefix);
 const digest=d=>hash({id:d.id,rev:d.rev,envelope:d.envelope,reason:d.reason,reminder:d.reminder});
 function save(d,next){next.rev=randomUUID();if(!cas(key(d.id),JSON.stringify(d),JSON.stringify(next)))err();return next;}
 function envelope(d,p){
  const current=d.envelope,to=(p.get('to')??current.to).trim(),subject=(p.get('subject')??current.subject).trim(),body=(p.get('body')??current.body).replace(/\r\n/g,'\n');
  if(to.toLowerCase()!==current.to.toLowerCase()||!subject||subject.length>180||/[\r\n]/.test(subject)||!body.trim()||body.length>6000)throw Error('Check the customer recipient, subject and message.');
  const attachments=p.has('files')?readFiles(p.get('files')):current.attachments;
  return {...current,to,subject,body,attachments};
 }
 async function reconcile(d){
  if(!['authorized','uncertain'].includes(d.status))return d;
  const isLive=require('./live-visit-outlook.cjs').self(d.envelope);
  const receiptKey=scope+(isLive?'live-deferred-email:':'simulated-deferred-email:')+d.id;
  let receipt=parse(receiptKey);
  const record=result=>isLive?{id:d.id,digest:d.approval,submitted:true,providerId:result.provider.id,delivery:'provider-confirmed'}:{id:d.id,digest:d.approval,delivered:false,simulated:true};
  // Explicit Check result is read-only at the provider, never a send retry.
  if(!receipt&&dispatch){
   try{const outcome=await dispatch(d,true),result=outcome?.result||outcome;if(result?.state==='sent'&&!!outcome.live===isLive)receipt=putOnce(receiptKey,record(result));}catch(e){if(['QA_CONCURRENT_CHANGE','QA_STORAGE_UNAVAILABLE'].includes(e.message))throw e;}
  }
  if(!receipt||receipt.digest!==d.approval||(isLive?receipt.delivery!=='provider-confirmed'||receipt.submitted!==true||!receipt.providerId:receipt.delivered!==false))return d.status==='uncertain'?d:save(d,{...d,status:'uncertain'});
  const s=await load(d.visitId);
  if(!s.finished||!s.authorization)err();
  const visit=parse(scope+'result:'+d.visitId+':0');
  if(s.destination==='Odoo'&&!s.crmUnavailable&&visit?.kind==='visit'&&visit.state==='verified')putOnce(scope+'employer-deferred-email:'+d.id,{visitId:d.visitId,recipient:d.envelope.to,subject:d.envelope.subject,status:isLive?'provider-confirmed':'simulated-send',receiptId:d.id});
  return save(d,{...d,status:isLive?'sent':'simulated',receipt});
 }
 async function update(id,p){
  let d=find(id);if(!d)err();
  if(!(await load(d.visitId)).finished)err();
  if(p.get('rev')!==d.rev)err();
  const cmd=p.get('cmd');
  if(cmd==='reconcile')return reconcile(d);
  if(d.status!=='draft')err();
  if(cmd==='save'||cmd==='autosave'){
   const reason=(p.get('reason')??d.reason).trim().slice(0,400);
   return save(d,{...d,envelope:envelope(d,p),reason});
  }
  if(cmd==='remind'){
   // Reminder only, never a scheduled send.
   return save(d,{...d,reminder:{due:plus(1,localDay(now())),time:null,timeZone:'America/Los_Angeles'}});
  }
  if(cmd==='cancel'&&p.get('digest')===digest(d))return save(d,{...d,status:'cancelled'});
  if(cmd==='send'&&d.envelope.requiresAttachment&&!d.envelope.attachments.length)throw Error('Attach the requested document before sending.');
  if(cmd!=='send'||p.get('digest')!==digest(d)||hash(envelope(d,p))!==hash(d.envelope)||(p.has('reason')&&p.get('reason').trim()!==d.reason))throw Error('Save edits before authorization.');
  await beforeSend(d);
  d=save(d,{...d,status:'authorized',approval:digest(d)});
  // Durable claim before simulated delivery; a restart with no receipt must
  // surface uncertainty. It cannot trigger a second dispatch.
  const isLive=require('./live-visit-outlook.cjs').self(d.envelope);
  try{
   if(dispatch){
    const outcome=await dispatch(d,false),result=outcome?.result||outcome;
    if(result?.state!=='sent'||!!outcome.live!==isLive)return await reconcile(d);
    if(isLive)putOnce(scope+'live-deferred-email:'+d.id,{id:d.id,digest:d.approval,submitted:true,providerId:result.provider.id,delivery:'provider-confirmed'});
   }else if(isLive)err();
   if(!isLive)putOnce(scope+'simulated-deferred-email:'+d.id,{id:d.id,digest:d.approval,delivered:false,simulated:true});
   return await reconcile(d);
  }
  catch(e){if(['QA_CONCURRENT_CHANGE','QA_STORAGE_UNAVAILABLE'].includes(e.message))throw e;return find(id);}

 }
 return {create,find,all,digest,update};
}
module.exports={pendingEmails};
