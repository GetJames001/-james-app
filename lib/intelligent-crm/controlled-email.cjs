'use strict';
// Single controlled self-mail, independent of all fictional CRM visit records.
// Reuses the existing Outlook compose endpoint logic through server-only callbacks.
const {personalMailbox}=require('../microsoft/compose.js');
const {hash}=require('../customer-database/model.cjs');
const {readFiles}=require('./email-files.cjs');
const {prepareRequest,reviewedSend}=require('./outlook-handoff.cjs');
const err=code=>{throw Error(code);};
const fixedAttachment='James CRM controlled integration test. Fictional data only. No customer information.\n';
function envelope(){
 return {sender:{email:personalMailbox},to:personalMailbox,subject:'James CRM — controlled email test',
  body:'Michael,\n\nThis is the controlled James CRM email integration test. No customer information is included.\n\nJames',
  attachments:readFiles(JSON.stringify([{name:'James-CRM-test.txt',base64:Buffer.from(fixedAttachment).toString('base64')}])),requiresAttachment:true};
}
const exact=()=>hash(envelope());
function controlledEmail({owner,store,compose,recover,approvedDigest='',mailbox}){
 if(!owner||mailbox!==personalMailbox)err('PERSONAL_MAILBOX_REQUIRED');
 const key='james:crm:controlled-email:v1:'+hash({owner,mailbox});
 const get=async()=>await store.get(key);
 const review=async()=>({envelope:envelope(),digest:exact(),state:(await get())?.state||'awaiting_approval'});
 const cas=async(old,next)=>{if(!await store.cas(key,old,next))err('CONTROLLED_TEST_STALE');return next;};
 const status=async()=>{
  const s=await get();
  if(!s)return review();
  if(s.digest!==exact())err('CONTROLLED_TEST_STALE');
  // Read-only correlation. Never retry a potentially submitted message.
  if(s.state!=='sent'&&s.provider&&['dispatching','confirmation_pending'].includes(s.state)){
   try{
    const current=await compose({action:'status',...s.provider});
    if(current.status==='sent'){
     try{await cas(s,{...s,state:'sent'});}catch{}
    }
   }catch{}
  }
  return review();
 };
 async function prepare(digest){
  if(digest!==exact()||approvedDigest!==exact())err('SEPARATE_APPROVAL_REQUIRED');
  if(await get())return review();
  // Create only after separate exact approval: ordinary Outlook UI could otherwise submit an exposed draft. Provider preparation itself does not submit.
  let s=await cas(null,{digest,state:'preparing'});
  let prepared,sendRequest;
  try{
   prepared=await compose(prepareRequest(envelope()));
   sendRequest=reviewedSend(envelope(),digest,prepared);
  }catch{
   try{await cas(s,{...s,state:'prepare_pending'});}catch{}
   return review();
  }
  const provider={id:sendRequest.id,revision:sendRequest.revision};
  await cas(s,{...s,state:'prepared',provider});
  return review();
 }
 // Only recover the existing unsent provider draft; never create or dispatch here.
 async function reconcile(digest){
  if(digest!==exact()||approvedDigest!==exact())err('SEPARATE_APPROVAL_REQUIRED');
  const s=await get();
  if(!s||s.digest!==exact()||s.state!=='prepare_pending'||s.provider||typeof recover!=='function')err('DRAFT_REVIEW_REQUIRED');
  const provider=await recover(envelope(),digest);
  if(!provider?.id||!/^[a-f0-9]{64}$/.test(provider.revision||''))err('DRAFT_REVIEW_REQUIRED');
  await cas(s,{...s,state:'prepared',provider});
  return review();
 }
 async function send(digest){
  if(digest!==exact()||approvedDigest!==exact())err('SEPARATE_APPROVAL_REQUIRED');
  let s=await get();
  if(!s||s.digest!==exact())err('DRAFT_REVIEW_REQUIRED');
  if(s.state!=='prepared')return status();
  // Claim the exact trusted provider ID and revision before dispatch.
  const sendRequest={action:'send',...s.provider};
  s=await cas(s,{...s,state:'dispatching'});
  // Existing sender also atomically claims provider draft ID and rereads its revision.
  // A crash or ambiguous response is status-only, never a new submission.
  try{
   const result=await compose(sendRequest);
   try{await cas(s,{...s,state:result.status==='sent'?'sent':'confirmation_pending'});}catch{}
  }catch{
   try{await cas(s,{...s,state:'confirmation_pending'});}catch{}
  }
  return review();
 }
 return {review,status,prepare,reconcile,send};
}
module.exports={envelope,exact,controlledEmail,fixedAttachment};
