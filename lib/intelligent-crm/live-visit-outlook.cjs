'use strict';
// Preview-only controlled self-mail path. Separate operator approval binds one
// operation plus exact envelope; owner review/authorization is independently
// required by the CRM journal. Never use the compressed visit snapshot as the
// provider operation ledger: its CAS occurs after normal handler work.
const {personalMailbox}=require('../microsoft/compose.js');
const {hash}=require('../customer-database/model.cjs');
const {createVisitEmailExecution}=require('./outlook-visit-execution.cjs');
const {openComposeContext,kv}=require('../routes/outlook-compose.js');
const {durableStore}=require('../routes/crm-email-test.js');
const {enabled:previewEnabled}=require('../routes/crm-email-preview-gate.js');
const validId=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const self=e=>String(e?.to||'').toLowerCase()===personalMailbox;
const approvalKey=(operationId,envelope)=>operationId+':'+hash(envelope);
function runtime(env=process.env){
 if(env.VERCEL!=='1'||!previewEnabled(env)||!validId(env.JAMES_CRM_LIVE_VISIT_ID))return null;
 const id=env.JAMES_CRM_LIVE_VISIT_ID;
 return {id,approved:env.JAMES_CRM_LIVE_VISIT_APPROVAL||'',command:kv,open:openComposeContext};
}
function createLiveVisitOutlook({config,flush,verifyApproval}){
 const {id,approved,command,open}=config;
 if(!validId(id)||typeof flush!=='function'||typeof verifyApproval!=='function'||typeof command!=='function'||typeof open!=='function')throw Error('LIVE_TEST_DISABLED');
 const prefix='james:crm:controlled-visit-outlook:v1:'+id+':';
 const durable=durableStore((...args)=>{
  // Only our own durable provider operation journal; existing compose transport
  // handles its own reviewed-draft claims independently.
  const key=args[0]==='GET'?args[1]:args[3];
  if(!['GET','EVAL'].includes(args[0])||typeof key!=='string'||!key.startsWith(prefix))throw Error('LIVE_TEST_DISABLED');
  return command(...args);
 });
 const eligible=({operationId,envelope,kind})=>self(envelope)&&envelope.sender?.email===personalMailbox&&
  (kind==='now'?new RegExp('^now:'+id+':[0-9]+$').test(operationId):kind==='deferred'&&operationId==='deferred:'+id)&&
  approved===approvalKey(operationId,envelope);
 const execution=createVisitEmailExecution({
  store:{get:op=>durable.get(prefix+op),cas:(op,before,after)=>durable.cas(prefix+op,before,after)},
  verifyApproval:async x=>eligible(x)&&await verifyApproval(x),open
 });
 return {id,eligible,async execute(x){
  if(!eligible(x)||!await verifyApproval(x))throw Error('SEPARATE_APPROVAL_REQUIRED');
  // Persist the locked CRM package/deferred authorization BEFORE any provider
  // operation and verify the snapshot CAS. A losing request cannot reach Graph.
  await flush();
  return execution.execute(x);
 }};
}
module.exports={runtime,self,approvalKey,createLiveVisitOutlook};
