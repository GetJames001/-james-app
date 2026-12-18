'use strict';
// Shared isolated fictional journal logic. The caller supplies an isolated key/value adapter.
const {randomUUID}=require('node:crypto');
const {createBridge}=require('./working-bridge.cjs');
const {plan,question}=require('./field-dialog.cjs');
const {localDay}=require('./field-schedule.cjs');
const model=require('../customer-database/model.cjs');
const {createStore}=require('../customer-database/storage.cjs');
const err=msg=>{throw Error(msg)};
const clone=structuredClone;
function createJournal({get,cas,list,close=()=>{},owner,workspaceId,sender,reviewKey,now=Date.now,permitCustomerData=true,readAppointment=()=>null,outlookFixture=null,liveConfig=null,flush=null}){
 const scope='crm:'+model.hash({owner,workspaceId})+':';
 const parse=k=>JSON.parse(get(k)||'null');
 const putOnce=(k,v)=>{const raw=JSON.stringify(v);if(!cas(k,null,raw)&&get(k)!==raw)err('OPERATION_ID_REUSED');if(get(k)!==raw)err('READBACK_UNVERIFIED');return parse(k);};
 const command=async a=>{if(a[0]==='GET')return get(a[1]);if(a[0]==='EVAL'){const [,,,key,mode,before,after]=a;return cas(key,mode==='absent'?null:before,after)?1:0;}err('OFFLINE_ONLY');};
 const canonical=createStore({command});
 const load=async id=>{const s=parse(scope+'draft:'+id);if(!s)err('NOT_FOUND');return s;};
 const bridge=createBridge({mode:'isolated-fixture',store:canonical,owner,workspaceId,sender,reviewKey,now,permitCustomerData,verifyApproval:async({digest,visitId,approval})=>{const s=await load(visitId);return s.locked&&s.authorization?.digest===approval&&s.match?.review?.digest===digest;}});
 // Only the trusted calendar reader may establish a scheduled visit's identity.
 const unavailable='Check the scheduled appointment. It changed or is no longer available. Your draft is preserved; no new action was authorized.';
 function currentAppointment(id){
  const a=typeof id==='string'&&id?readAppointment(id):null;
  if(!a||a.id!==id||!a.person?.name||!a.person?.company||a.cancelled||a.canceled||/^(?:cancelled|canceled|deleted|removed)$/i.test(a.status||''))err(unavailable);
  return {appointment:clone(a),fingerprint:model.hash(a)};
 }
 function assertAppointment(s){
  if(!s.scheduled)return null;
  const current=currentAppointment(s.appointmentId);
  if(!s.appointmentFingerprint||current.fingerprint!==s.appointmentFingerprint)err(unavailable);
  return {id:s.appointmentId,fingerprint:current.fingerprint};
 }
 const appointmentAvailable=id=>{try{currentAppointment(id);return true;}catch{return false;}};
 const appointmentCurrent=s=>{try{return !!assertAppointment(s);}catch{return false;}};
 const save=async(s,old)=>{
  // Synchronous fixture reader rechecked immediately before the lock CAS.
  if(s.locked&&(!old||!JSON.parse(old).locked))assertAppointment(s);
  s.rev=randomUUID();if(!cas(scope+'draft:'+s.id,old,JSON.stringify(s)))err('STALE');return s;
 };
 const create=async(context={})=>{
  const s=bridge.start();
  if(context.scheduled){
   const {appointment,fingerprint}=currentAppointment(context.appointmentId);
   Object.assign(s,{scheduled:true,appointmentId:appointment.id,appointmentFingerprint:fingerprint,person:clone(appointment.person),history:appointment.history||''});
  }else Object.assign(s,context);
  if(s.destination!=='Odoo'||s.locked)err('INVALID_CONTEXT');return save(s,null);
 };
 const all=()=>list(scope+'draft:');
 // Default network-denied test provider. Controlled self-mail is available only
 // on the hosted branch when the exact operation is separately enabled.
 let outlook=null,pending,live=null;
 const {self,createLiveVisitOutlook}=require('./live-visit-outlook.cjs');
 const verifyApproval=async({operationId,envelope,approval,kind})=>{
    const [tag,visitId,index]=operationId.split(':');if(tag!==kind||!visitId)return false;
    const s=await load(visitId);
    if(!s.locked||!s.authorization||s.authorization.digest!==reviewHash({...s,rev:s.authorization.approvedRevision},s.match))return false;
    if(kind==='deferred'){
     const d=pending.find(visitId);
     return index===undefined&&s.finished&&['authorized','uncertain'].includes(d?.status)&&d.approval===approval&&model.hash(envelope)===model.hash(d.envelope);
    }
    const a=plan(s)[Number(index)];
    return kind==='now'&&/^\d+$/.test(index||'')&&a?.kind==='package'&&s.authorization.digest===approval&&model.hash(a)===model.hash(envelope);
 };
 if(outlookFixture){
  if(typeof outlookFixture.open!=='function'||sender.email!==require('../microsoft/compose.js').personalMailbox)err('FIXTURE_ONLY');
  const {createVisitEmailExecution}=require('./outlook-visit-execution.cjs');
  const k=id=>scope+'outlook-operation:'+id;
  outlook=createVisitEmailExecution({store:{get:id=>parse(k(id)),cas:(id,before,after)=>cas(k(id),before===null?null:JSON.stringify(before),JSON.stringify(after))},
   open:outlookFixture.open,verifyApproval:async x=>/^[^@]+@[^@]+\.invalid$/i.test(x.envelope?.to||'')&&await verifyApproval(x)});
 }
 if(liveConfig)live=createLiveVisitOutlook({config:liveConfig,flush,verifyApproval});
 const requireLive=x=>{if(!live?.eligible(x))err('Check the controlled self-email approval. No email was authorized.');};
 const send=async(x)=>{
  if(self(x.envelope)){requireLive(x);const result=await live.execute(x);return {result,live:true};}
  if(outlook)return {result:await outlook.execute(x),live:false};
  return {result:x.statusOnly?null:{state:'sent'},live:false};
 };
 pending=require('./pending-email.cjs').pendingEmails({scope,get,parse,cas,putOnce,list,load,now,
  beforeSend:d=>{if(self(d.envelope))requireLive({operationId:'deferred:'+d.id,envelope:d.envelope,kind:'deferred'});},
  ...(outlook||live?{dispatch:(d,statusOnly)=>send({operationId:'deferred:'+d.id,envelope:d.envelope,approval:d.approval,kind:'deferred',statusOnly})}:{})});
 const prepare=async s=>{
  const appointment=assertAppointment(s);
  for(const [i,a] of plan(s).entries())if(a.kind==='package'&&self(a))requireLive({operationId:'now:'+s.id+':'+i,envelope:a,kind:'now'});
  if(plan(s).some(a=>a.due&&(a.due<localDay(now())||a.dueAt&&Date.parse(a.dueAt)<now())))err('Check the action date. It is in the past.');
  const review=await bridge.review(s);
  if(review.canonical.status==='hold')err('Check the selected customer details.');
  // Bind the current trusted calendar identity/version to the exact reviewed package.
  assertAppointment(s);
  return {mode:review.canonical.status,review,...(appointment?{appointment}:{})};
 };
 const reviewHash=(s,match)=>model.hash({id:s.id,rev:s.rev,match,actions:plan(s)});
 const key=(s,i)=>scope+'result:'+s.id+':'+i;
 const rows=async s=>!s.locked?[]:plan(s).map((a,i)=>parse(key(s,i))||{kind:a.kind,payload:a,state:'pending'});
 const done=(s,i)=>!!parse(scope+'done:'+s.id+':'+i);
 async function complete(s,i){i=Number(i);const a=plan(s)[i];if(!s.finished||a?.kind!=='task'||a.awaiting||!a.due||!(await rows(s))[i]?.receipt)err('STALE');putOnce(scope+'done:'+s.id+':'+i,{id:s.id,index:i});}
 // The approved package is persisted before execution by the existing field engine.
 // Fictional provider rows and their receipts are independently read back; exact replay only.
 async function executeAuthorized(s,{statusOnly=false}={}){
  const persisted=await load(s.id);
  if(!persisted.locked||!persisted.authorization||persisted.authorization.digest!==s.authorization?.digest||
     persisted.authorization.digest!==reviewHash({...persisted,rev:persisted.authorization.approvedRevision},persisted.match))err('AUTHORIZATION_REQUIRED');
  // Recheck before dispatch, including restart recovery. A completed visit is
  // already verified and viewing it must not depend on today's calendar.
  if(!persisted.finished&&!statusOnly){
   const appointment=assertAppointment(persisted);
   if(appointment&&model.hash(appointment)!==model.hash(persisted.match.appointment||null))err(unavailable);
  }
  const items=plan(persisted);
  let allVerified=true;
  for(const [i,a] of items.entries()){
   const existing=parse(key(s,i));
   if(existing){if(model.hash(existing.payload)!==model.hash(a))err('OPERATION_ID_REUSED');continue;}
   // Automatic reconciliation cannot initiate another approved action. The only
   // permitted new journal row is the existing mail receipt and its activity,
   // after a previously verified fictional visit and provider confirmation.
   if(statusOnly&&a.kind!=='package'&&a.kind!=='emailActivity'){allVerified=false;continue;}
   if(statusOnly&&a.kind==='emailActivity'&&!items.some(x=>x.kind==='package')){allVerified=false;continue;}
   try{
    let reference,mailDelivery;
    const request=s.id+':'+i;
    if(a.kind==='personalActivity'){
     if(persisted.match.review.canonical.status==='existing'){
      const result=await bridge.recordCanonical(persisted.match.review,persisted.authorization.digest);reference=result.receipt.activityId;
     }
     // Only narrowly scoped commitments, not a copy of employer contact data.
     putOnce(scope+'personal:'+request,{visitId:s.id,commitments:a.commitments,canonicalActivityId:reference||null});
    }else if(a.kind==='visit'||a.kind==='emailActivity'){
     // Explicit fictional employer database: independent contact identity/visit activity.
     const p=persisted.person,contactKey=model.hash({company:model.normal(p.company),email:model.normal(p.email),name:model.normal(p.name)});
     const contact=scope+'employer-contact:'+contactKey;
     if(a.kind==='emailActivity'){
      const mail=items.findIndex(x=>x.kind==='package'||x.emailDraft),visit=items.findIndex(x=>x.kind==='visit');
      const mailRow=parse(key(s,mail)),visitRow=parse(key(s,visit));
      if(mailRow?.state!=='verified'||visitRow?.state!=='verified'||!mailRow.receipt||!visitRow.receipt)err('EMAIL_ACTIVITY_PENDING');
     }
     // Automatic confirmation may document a known prior visit's confirmed
     // email only. It may not introduce a contact or recreate missing visit data.
     if(statusOnly&&!parse(contact))err('READBACK_UNVERIFIED');
     if(!get(contact))putOnce(contact,{company:p.company,name:p.name,email:p.email||''});
     if(!parse(contact))err('READBACK_UNVERIFIED');
     const delivery=a.kind==='emailActivity'?parse(key(s,items.findIndex(x=>x.kind==='package')))?.receipt?.mailDelivery:null;
     putOnce(scope+'employer:'+request,{contactKey,visitId:s.id,action:a,...(a.kind==='visit'?{notes:persisted.notes,occurredAt:persisted.occurredAt}:{}),...(delivery?{mailDelivery:delivery}:{})});
    }else if(a.kind==='package'){
     const {result,live:isLive}=await send({operationId:'now:'+s.id+':'+i,envelope:a,approval:persisted.authorization.digest,kind:'now',statusOnly});
     if(result?.state!=='sent')err('EMAIL_CONFIRMATION_PENDING');
     if(isLive){
      mailDelivery='provider-confirmed';
      putOnce(scope+'live-email:'+request,{action:a,submitted:true,providerId:result.provider.id,delivery:'provider-confirmed'});
     }else putOnce(scope+'simulated-email:'+request,{action:a,delivered:false});
    }else if(a.kind==='task'){
     if(a.awaiting==='email-draft')pending.create(persisted,a);
     putOnce(scope+'task:'+request,{action:a,visitId:s.id,status:a.awaiting?'pending':'scheduled'});
    }else err('UNSUPPORTED_ACTION');
    putOnce(key(s,i),{kind:a.kind,payload:a,state:'verified',receipt:{recordId:reference||request,verifiedAt:new Date(now()).toISOString(),...(mailDelivery?{mailDelivery}:{})}});
   }catch(e){if(['QA_CONCURRENT_CHANGE','QA_STORAGE_UNAVAILABLE'].includes(e.message))throw e;allVerified=false;}
  }
  return allVerified&&(await rows(s)).every(r=>r.state==='verified');
 }
 // Used only by the private hosted briefing: expose one exact, previously
 // authorized live send or deferred send requiring confirmation. No provider
 // calls and no state changes while rendering a page.
 function confirmationTarget(){
  if(!live)return null;
  const s=parse(scope+'draft:'+live.id);
  if(!s?.locked||!s.authorization)return null;
  if(s.finished){
   const d=pending.find(s.id);
   if(d&&['authorized','uncertain'].includes(d.status)&&live.eligible({operationId:'deferred:'+d.id,envelope:d.envelope,kind:'deferred'}))
    return {kind:'email',id:d.id,rev:d.rev};
  }else for(const [i,a] of plan(s).entries()){
   if(a.kind==='package'&&!parse(key(s,i))&&live.eligible({operationId:'now:'+s.id+':'+i,envelope:a,kind:'now'}))return {kind:'visit',id:s.id,rev:s.rev};
  }
  return null;
 }
 return {canonical,command,scope,create,load,save,all,pending,prepare,reviewHash,rows,done,complete,executeAuthorized,appointmentAvailable,appointmentCurrent,confirmationTarget,close,get,parse};
}
module.exports={createJournal};
