'use strict';
// Server-only, exact approved controlled self-test reconciliation.
// No creates, edits, deletes or sends. The only write is the existing sender's
// review revision, conditional on no prior submission and the same revision.
const {createHash}=require('node:crypto');
const {reviewDraft,personalMailbox}=require('../microsoft/compose.js');
const {hash}=require('../customer-database/model.cjs');
const {prepareRequest}=require('./outlook-handoff.cjs');
const reject=()=>{throw Error('DRAFT_REVIEW_REQUIRED');};
// Microsoft plain-text transport can fold lines, alter CRLF and append whitespace.
// This is narrow to the fixed self-test (no other body/recipient or lexical variation).
const fold=s=>typeof s==='string'?s.replace(/[ \t\r\n]+/g,' ').replace(/^ | $/g,''):null;
async function recoverControlledDraft(envelope,digest,{mailbox,graph,kv}){
 if(mailbox!==personalMailbox||hash(envelope)!==digest||envelope.to!==personalMailbox)reject();
 const expected=prepareRequest(envelope);
 if(expected.files.length!==1)reject();
 // Search the whole mailbox including Sent Items, not just drafts. Require one
 // candidate and no pagination: even another matching message blocks adoption.
 const matches=await graph.findExactSubject(expected.subject);
 if(matches?.['@odata.nextLink']||!Array.isArray(matches?.value)||matches.value.length!==1)reject();
 const candidate=matches.value[0],id=candidate.id;
 if(candidate.isDraft!==true||candidate.subject!==expected.subject||typeof id!=='string'||!/^[A-Za-z0-9_+=/-]{1,1024}$/.test(id))reject();
 const snapshot=await graph.readDraft(id);
 const r=reviewDraft(mailbox,snapshot.draft,snapshot.attachments);
 const sender=snapshot.draft.sender?.emailAddress?.address;
 if(snapshot.draft.id!==id||r.from.toLowerCase()!==personalMailbox||(sender!==undefined&&String(sender).toLowerCase()!==personalMailbox)||
    JSON.stringify(r.to)!==JSON.stringify(expected.to)||r.cc.length||r.bcc.length||
    r.subject!==expected.subject||String(r.contentType).toLowerCase()!=='text'||
    fold(r.message)!==fold(expected.message)||snapshot.attachments.length!==1)reject();
 // Verify exact raw bytes, not Microsoft MIME/storage size metadata.
 const f=expected.files[0],a=snapshot.attachments[0];
 if(!a.id||a.name!==f.name)reject();
 const saved=await graph.readAttachment(id,a.id);
 if(saved.id!==a.id||saved.name!==f.name||saved['@odata.type']!=='#microsoft.graph.fileAttachment'||
    saved.isInline!==false||String(saved.contentType).toLowerCase()!==f.contentType||
    typeof saved.contentBytes!=='string')reject();
 const raw=Buffer.from(saved.contentBytes,'base64');
 if(raw.toString('base64')!==saved.contentBytes||!raw.equals(Buffer.from(f.contentBytes,'base64'))||
    createHash('sha256').update(raw).digest('hex')!==envelope.attachments[0].sha256)reject();
 // Revalidate the exact snapshot after payload inspection to prevent concurrent change.
 const current=await graph.readDraft(id);
 if(reviewDraft(mailbox,current.draft,current.attachments).revision!==r.revision)reject();
 const key='james:outlook:compose:'+mailbox+':'+id;
 const bound=await kv('EVAL',
  "if redis.call('GET', KEYS[2]) then return 0 end local old=redis.call('GET', KEYS[1]); if old and old ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[1]); return 1",
  '2',key+':review',key+':submitted',r.revision);
 if(Number(bound)!==1)reject();
 return {id,revision:r.revision};
}
module.exports={recoverControlledDraft};
