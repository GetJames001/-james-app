'use strict';
// Provider-neutral CRM action adapter using the already verified server-only
// Outlook sender. No provider connection on module load. The calling journal
// supplies the durable operation store and checks the persisted CRM approval.
// The only current runtime wiring is an isolated, network-denied QA fixture.
const {hash}=require('../customer-database/model.cjs');
const {prepareRequest}=require('./outlook-handoff.cjs');
const {openComposeContext,composeAction}=require('../routes/outlook-compose.js');
const {reviewDraft,personalMailbox}=require('../microsoft/compose.js');
const {createHash}=require('node:crypto');
const fail=()=>{throw Error('CRM_EMAIL_REVIEW_REQUIRED');};
const clean=s=>String(s).replace(/\r\n/g,'\n').replace(/\r/g,'\n').replace(/\n+$/,'');
const fold=s=>clean(s).replace(/[ \t\n]+/g,' ').replace(/^ | $/g,'');
function bodyMatches(actual,approved){
 if(typeof actual!=='string'||typeof approved!=='string')return false;
 if(clean(actual)===clean(approved))return true;
 // The verified Graph plain-text transport folds ordinary prose lines.
 // Treat formatting-sensitive text as exact-only rather than altering it.
 if(/\t| {2,}|^ /m.test(approved))return false;
 return fold(actual)===fold(approved);
}
async function checkedRevision(e,result,context){
 const expected=prepareRequest(e),{graph,mailbox}=context,id=result?.id,provided=result?.review;
 if(mailbox!==personalMailbox||!id||!provided?.revision||!Array.isArray(provided.attachments))fail();
 const first=await graph.readDraft(id);
 const r=reviewDraft(mailbox,first.draft,first.attachments),sender=first.draft.sender?.emailAddress?.address;
 if(first.draft.id!==id||r.revision!==provided.revision||r.from.toLowerCase()!==personalMailbox||
    sender!==undefined&&String(sender).toLowerCase()!==personalMailbox||
    JSON.stringify(r.to)!==JSON.stringify(expected.to)||r.cc.length||r.bcc.length||
    String(r.contentType).toLowerCase()!=='text'||r.subject!==expected.subject||
    !bodyMatches(r.message,expected.message)||first.attachments.length!==expected.files.length)fail();
 const remaining=new Map(first.attachments.map(a=>[a.id,a]));
 if(remaining.size!==first.attachments.length)fail();
 for(const f of expected.files){
  const found=[...remaining.values()].filter(a=>a.name===f.name);
  if(found.length!==1)fail();
  const a=found[0],file=await graph.readAttachment(id,a.id);
  if(file.id!==a.id||file.name!==f.name||file['@odata.type']!=='#microsoft.graph.fileAttachment'||file.isInline!==false||
     String(file.contentType).toLowerCase()!==f.contentType||typeof file.contentBytes!=='string')fail();
  const bytes=Buffer.from(file.contentBytes,'base64'),approved=e.attachments.find(x=>x.name===f.name);
  if(bytes.toString('base64')!==file.contentBytes||!bytes.equals(Buffer.from(f.contentBytes,'base64'))||
     createHash('sha256').update(bytes).digest('hex')!==approved?.sha256)fail();
  remaining.delete(a.id);
 }
 if(remaining.size)fail();
 const second=await graph.readDraft(id);
 if(reviewDraft(mailbox,second.draft,second.attachments).revision!==r.revision)fail();
 return {id,revision:r.revision};
}
function createVisitEmailExecution({store,verifyApproval,open=openComposeContext,compose=composeAction}){
 if(!store||typeof store.get!=='function'||typeof store.cas!=='function'||typeof verifyApproval!=='function')fail();
 const get=async key=>await store.get(key);
 const set=async(key,old,next)=>{if(!await store.cas(key,old,next))fail();return next;};
 async function execute({operationId,envelope,approval,kind,statusOnly=false}){
  if(!/^[a-zA-Z0-9:_-]{1,180}$/.test(operationId||'')||!['now','deferred'].includes(kind)||!approval||
     !await verifyApproval({operationId,envelope,approval,kind}))fail();
  const e=structuredClone(envelope),digest=hash(e);
  // Never implicitly approve a changed envelope on restart.
  let state=await get(operationId);
  if(state&&(state.digest!==digest||state.approval!==approval||state.kind!==kind))fail();
  if(state?.state==='sent')return state;
  // A crash in provider creation is uncertain, never create another draft.
  if(state?.state==='preparing'||state?.state==='prepare_pending')return state;
  if(state&&['dispatching','confirmation_pending'].includes(state.state)){
   // Status only after uncertain submission, through the same sender & immutable ID.
   try{const context=await open();const result=await compose({action:'status',...state.provider},context);
    if(result.status==='sent')return await set(operationId,state,{...state,state:'sent'});
   }catch{}
   return await get(operationId);
  }
  if(statusOnly)return state;
  if(!state){
   // Validate approved package before provider work; durable create claim first.
   const request=prepareRequest(e);
   state=await set(operationId,null,{digest,approval,kind,state:'preparing'});
   try{
    const context=await open();
    if(context.mailbox!==personalMailbox)fail();
    const result=await compose(request,context),provider=await checkedRevision(e,result,context);
    state=await set(operationId,state,{...state,state:'prepared',provider});
   }catch{
    const current=await get(operationId);
    if(current?.state==='preparing')try{return await set(operationId,current,{...current,state:'prepare_pending'});}catch{}
    return await get(operationId);
   }
  }
  if(state?.state!=='prepared')return state;
  // Claim before invoking existing authenticated, revision-checked Outlook sender.
  const claimed=await set(operationId,state,{...state,state:'dispatching'});
  try{
   const context=await open();
   const result=await compose({action:'send',...claimed.provider},context);
   return await set(operationId,claimed,{...claimed,state:result.status==='sent'?'sent':'confirmation_pending'});
  }catch{
   const current=await get(operationId);
   if(current?.state==='dispatching')try{return await set(operationId,current,{...current,state:'confirmation_pending'});}catch{}
   return await get(operationId);
  }
 }
 return {execute};
}
module.exports={createVisitEmailExecution,checkedRevision,bodyMatches};
