'use strict';
// Pure handoff contract for the existing authenticated Outlook compose route.
// No provider calls, credential access, or live sender is registered in CRM.
const {personalMailbox}=require('../microsoft/compose.js');
const {readFiles}=require('./email-files.cjs');
const {hash}=require('../customer-database/model.cjs');
function prepareRequest(envelope){
 if(envelope?.sender?.email?.toLowerCase()!==personalMailbox)throw Error('PERSONAL_MAILBOX_REQUIRED');
 if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(envelope.to)||!envelope.subject?.trim()||!envelope.body?.trim())throw Error('DRAFT_REVIEW_REQUIRED');
 const files=readFiles(JSON.stringify(envelope.attachments||[]));
 if(envelope.requiresAttachment&&!files.length)throw Error('ATTACHMENT_REQUIRED');
 return {action:'prepare',to:[envelope.to],subject:envelope.subject,message:envelope.body,files:files.map(f=>({name:f.name,contentType:f.contentType,contentBytes:f.base64}))};
}
// Existing route verifies attachment bytes during prepare. Verify the complete
// provider review matches the approved local envelope before allowing send.
// The caller must durably bind id/revision to one owner-scoped approval and
// reconcile uncertain creation/submission before retrying. Not connected live.
function reviewedSend(envelope,approvedHash,result){
 if(hash(envelope)!==approvedHash)throw Error('DRAFT_REVIEW_REQUIRED');
 const expected=prepareRequest(envelope),r=result?.review;
 if(!r||!result.id||!r.revision||!/^[0-9a-f]{64}$/.test(r.revision)||r.from?.toLowerCase()!==personalMailbox||
  JSON.stringify(r.to)!==JSON.stringify(expected.to)||r.cc?.length||r.bcc?.length||r.subject!==expected.subject||r.message!==expected.message||
  String(r.contentType).toLowerCase()!=='text'||!Array.isArray(r.attachments)||r.attachments.length!==expected.files.length||
  expected.files.some(f=>!r.attachments.some(a=>a.name===f.name&&a.size===Buffer.from(f.contentBytes,'base64').length)))throw Error('DRAFT_REVIEW_REQUIRED');
 return {action:'send',id:result.id,revision:r.revision};
}
module.exports={prepareRequest,reviewedSend};
