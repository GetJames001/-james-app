'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {envelope,exact,controlledEmail}=require('../lib/intelligent-crm/controlled-email.cjs');
const {recoverControlledDraft}=require('../lib/intelligent-crm/controlled-recovery.cjs');
const {personalMailbox,reviewDraft,sendReviewedDraft}=require('../lib/microsoft/compose.js');
const {createComposeGraph}=require('../lib/microsoft/compose-graph.js');
const {createHandler}=require('../lib/routes/crm-email-test.js');
const auth=require('../lib/auth.js');
const subject=envelope().subject, id='existing-draft', raw=envelope().attachments[0].base64;
function fixture({extra,modifiedBody,wrongRecipient,wrongSender,badBytes,wrongType,inline,changed,prior,conflict,notDraft,paginated}={}){
 const log=[], rows=new Map(), d={id,isDraft:!notDraft,changeKey:'original-ck',subject,from:{emailAddress:{address:personalMailbox}},
  toRecipients:[{emailAddress:{address:wrongRecipient?'someone@example.invalid':personalMailbox}}],ccRecipients:[],bccRecipients:[],
  sender:{emailAddress:{address:wrongSender?'someone@example.invalid':personalMailbox}},
  body:{contentType:'text',content:modifiedBody??'Michael, This is the controlled James CRM email integration test. No customer\ninformation is included. James\n\n'}};
 const meta={name:'James-CRM-test.txt',id:'attachment-1',size:291};
 const snapshot=()=>({draft:structuredClone(d),attachments:[{...meta}]});
 let reads=0, submitted=0, creates=0;
 const graph={
   async findExactSubject(s){log.push('search');assert.equal(s,subject);return{value:[{id,isDraft:d.isDraft,subject},...(extra?[{id:'second',isDraft:false,subject}]:[])],...(paginated?{'@odata.nextLink':'next'}:{})};},
   async readDraft(i){assert.equal(i,id);log.push('read');reads++;const x=snapshot();if(changed&&reads>1)x.draft.changeKey='changed';return x;},
   async readAttachment(i,a){assert.equal(i,id);assert.equal(a,meta.id);log.push('bytes');return{...meta,'@odata.type':'#microsoft.graph.fileAttachment',isInline:!!inline,contentType:wrongType?'text/html':'text/plain',contentBytes:badBytes?'YQ==':raw};},
   async sendDraft(i){assert.equal(i,id);submitted++;d.isDraft=false;},
   async confirmSubmission(){return {status:submitted?'sent':'confirmation_pending'};}
 };
 const prefix='james:outlook:compose:'+personalMailbox+':'+id;
 if(prior)rows.set(prefix+':submitted','claimed');
 if(conflict)rows.set(prefix+':review','other');
 const kv=async(cmd,script,n,review,claim,rev)=>{
  assert.equal(cmd,'EVAL');assert.equal(n,'2');assert.equal(review,prefix+':review');assert.equal(claim,prefix+':submitted');
  log.push('bind');if(rows.has(claim)||(rows.has(review)&&rows.get(review)!==rev))return 0;rows.set(review,rev);return 1;
 };
 const context={mailbox:personalMailbox,graph,kv};
 let journal={digest:exact(),state:'prepare_pending'};
 const store={get:async()=>structuredClone(journal),cas:async(key,old,next)=>{if(JSON.stringify(old)!==JSON.stringify(journal))return false;journal=structuredClone(next);return true;}};
 const compose=async b=>{
  if(b.action==='prepare'){creates++;throw Error('must not create');}
  if(b.action==='status')return graph.confirmSubmission(b.id);
  return sendReviewedDraft({mailbox:personalMailbox,draftId:b.id,approvedRevision:b.revision,graph,submissions:{
   get:async()=>rows.get(prefix+':submitted'),claim:async()=>{if(rows.has(prefix+':submitted')||rows.get(prefix+':review')!==b.revision)return false;rows.set(prefix+':submitted',b.revision);return true;}
  }});
 };
 const build=(approval=exact())=>controlledEmail({owner:'owner',store,compose,recover:(e,h)=>recoverControlledDraft(e,h,context),mailbox:personalMailbox,approvedDigest:approval});
 return{context,log,rows,d,meta,build,store,journal:()=>journal,count:()=>({submitted,creates})};
}
test('actual reported transport shape and MIME size: existing exact raw attachment recovery, no create, then once-only send after restart',async()=>{
 const f=fixture(),a=f.build();assert.equal((await a.review()).state,'prepare_pending');
 assert.equal((await a.reconcile(exact())).state,'prepared');
 assert.deepEqual(f.log,['search','read','bytes','read','bind']);assert.deepEqual(f.count(),{submitted:0,creates:0});
 assert.equal(f.journal().provider.id,id);
 assert.equal((await f.build().send(exact())).state,'sent');
 assert.equal((await f.build().send(exact())).state,'sent');assert.deepEqual(f.count(),{submitted:1,creates:0});
});
test('reject changed text, extra recipient, wrong bytes/type, inline attachment, draft mutation, duplicate candidates, prior submit, conflicting review, sent item, pagination',async()=>{
 for(const opts of [{modifiedBody:'Different text'},{modifiedBody:envelope().body+'\u00a0'},{wrongRecipient:true},{wrongSender:true},{badBytes:true},{wrongType:true},{inline:true},{changed:true},{extra:true},{prior:true},{conflict:true},{notDraft:true},{paginated:true}]){
  const f=fixture(opts);await assert.rejects(f.build().reconcile(exact()),/DRAFT_REVIEW_REQUIRED|DRAFT_NOT_AVAILABLE/);
  assert.equal(f.journal().state,'prepare_pending');assert.deepEqual(f.count(),{submitted:0,creates:0});
 }
});
test('separate exact approval required; repeat reconciliation and missing pointer guard',async()=>{
 const f=fixture();await assert.rejects(f.build('').reconcile(exact()),/SEPARATE_APPROVAL_REQUIRED/);
 await assert.rejects(f.build().reconcile('changed'),/SEPARATE_APPROVAL_REQUIRED/);assert.deepEqual(f.log,[]);
 await f.build().reconcile(exact());await assert.rejects(f.build().reconcile(exact()),/DRAFT_REVIEW_REQUIRED/);
 assert.deepEqual(f.count(),{submitted:0,creates:0});
});
test('concurrent recovery adopts at most once; provider send only once',async()=>{
 const f=fixture();const results=await Promise.allSettled([f.build().reconcile(exact()),f.build().reconcile(exact())]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 await Promise.allSettled([f.build().send(exact()),f.build().send(exact())]);assert.equal(f.count().submitted,1);assert.equal(f.count().creates,0);
});
test('subject lookup is server-filtered, read-only, bounded, uses immutable IDs',async()=>{
 const graph=createComposeGraph('fixture',async(url,options)=>{const u=new URL(url);assert.equal(u.pathname,'/v1.0/me/messages');assert.equal(u.searchParams.get('$filter'),"subject eq '"+subject+"'");assert.equal(u.searchParams.get('$top'),'2');assert.equal(options.method,'GET');assert.match(options.headers.Prefer,/ImmutableId/);return{ok:true,status:200,json:async()=>({value:[]})};});
 assert.deepEqual(await graph.findExactSubject(subject),{value:[]});
});
