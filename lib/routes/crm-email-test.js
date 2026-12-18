'use strict';
const {requireAuth,privateNoStore}=require('../auth.js');
const {openComposeContext,composeAction,kv}=require('./outlook-compose.js');
const {personalMailbox}=require('../microsoft/compose.js');
const {controlledEmail,envelope,exact}=require('../intelligent-crm/controlled-email.cjs');
// No activation in production or the no-network fictional QA server.
// No changes to environment configuration are part of this checkpoint.
const {enabled}=require('./crm-email-preview-gate.js');
const {recoverControlledDraft}=require('../intelligent-crm/controlled-recovery.cjs');
const durableStore=command=>({
 get:async key=>{const raw=await command('GET',key);return raw===null||raw===undefined?null:JSON.parse(raw);},
 cas:async(key,old,next)=>Number(await command('EVAL',
  "local current=redis.call('GET',KEYS[1]); if ARGV[1]=='absent' then if current then return 0 end else if current~=ARGV[2] then return 0 end end; redis.call('SET',KEYS[1],ARGV[3]); return 1",
  '1',key,old===null?'absent':'present',old===null?'':JSON.stringify(old),JSON.stringify(next)))===1
});
function createHandler({env=process.env,open=openComposeContext,execute=composeAction,command=kv}={}){
 return async(req,res)=>{
  privateNoStore(res);
  if(!enabled(env))return res.status(404).json({error:'NOT_FOUND'});
  if(req.method!=='POST')return res.status(405).end();
  const session=requireAuth(req,res,{csrf:true});if(!session)return;
  const {action,digest}=req.body||{};
  if(!['review','verify','status','prepare','reconcile','send'].includes(action))return res.status(400).json({error:'INVALID_ACTION'});
  // Separate operator-approved exact digest required BEFORE any provider operation on prepare or send path.
  if(['prepare','reconcile','send'].includes(action)&&(digest!==exact()||env.JAMES_CRM_CONTROLLED_APPROVAL!==exact()))return res.status(403).json({error:'SEPARATE_APPROVAL_REQUIRED'});
  try{
   // The application has precisely one owner; stable across session rekeys.
   const owner=req.jamesIdentity;
   if(action==='review'){
    const service=controlledEmail({owner,store:durableStore(command),mailbox:personalMailbox,compose:()=>{throw Error('REVIEW_ONLY');}});
    return res.status(200).json(await service.review());
   }
   const context=await open();
   if(action==='verify')return res.status(200).json(await execute({action:'verify'},context));
   const service=controlledEmail({owner,store:durableStore(command),mailbox:context.mailbox,compose:body=>execute(body,context),recover:(envelope,digest)=>recoverControlledDraft(envelope,digest,context),approvedDigest:env.JAMES_CRM_CONTROLLED_APPROVAL});
   return res.status(200).json(action==='send'?await service.send(digest):action==='prepare'?await service.prepare(digest):action==='reconcile'?await service.reconcile(digest):await service.status());
  }catch(e){
   const code=['MAIL_PERMISSION_REQUIRED','PERSONAL_MAILBOX_REQUIRED','CONTROLLED_TEST_STALE','DRAFT_REVIEW_REQUIRED','SEPARATE_APPROVAL_REQUIRED'].includes(e.message)?e.message:'CONTROLLED_TEST_UNAVAILABLE';
   return res.status(code==='CONTROLLED_TEST_UNAVAILABLE'?502:['CONTROLLED_TEST_STALE','DRAFT_REVIEW_REQUIRED'].includes(code)?409:403).json({error:code});
  }
 };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports.enabled=enabled;
module.exports.durableStore=durableStore;
