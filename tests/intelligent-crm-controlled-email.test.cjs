'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {envelope,exact,controlledEmail}=require('../lib/intelligent-crm/controlled-email.cjs');
const {openComposeContext,composeAction}=require('../lib/routes/outlook-compose.js');
const {createHandler,enabled,durableStore}=require('../lib/routes/crm-email-test.js');
const auth=require('../lib/auth.js'),{personalMailbox}=require('../lib/microsoft/compose.js');
function setup({lostPrepare=false,lostSend=false,mutate=false,wrongMailbox=false,noSendScope=false}={}){
 const rows=new Map(),calls=[],state={draft:null,attachments:[],sent:false,created:0,submitted:0};
 async function command(cmd,...args){calls.push(['kv',cmd,args[0]]);if(cmd==='GET')return args[0]==='microsoft:personal:refresh_token'?'fixture-refresh':rows.get(args[0])??null;
 if(cmd==='SET'){rows.set(args[0],args[1]);return 'OK';}
 if(cmd==='EVAL'){
  const [script,n,...rest]=args;
  if(n==='1'){const [key,mode,old,value]=rest;const current=rows.get(key)??null;if(mode==='absent'?current!==null:current!==old)return 0;rows.set(key,value);return 1;}
  if(n==='2'){const [review,claim,rev]=rest;if(rows.get(review)!==rev||rows.has(claim))return 0;rows.set(claim,rev);return 1;}
 }throw Error('unexpected KV command');}
 const result=(value,status=200)=>({ok:status<400,status,json:async()=>value});
 async function request(url,opt){
  const u=new URL(url),method=opt.method||'GET',p=u.pathname+u.search;
  calls.push(['network',method,u.hostname,p]);
  if(u.hostname==='login.microsoftonline.com')return result({access_token:'fixture-access',scope:noSendScope?'User.Read Mail.ReadWrite':'User.Read Mail.ReadWrite Mail.Send'});
  assert.equal(u.hostname,'graph.microsoft.com');assert.equal(opt.headers.Authorization,'Bearer fixture-access');
  if(p.startsWith('/v1.0/me?$select='))return result({mail:wrongMailbox?'wrong@example.invalid':personalMailbox});
  if(p==='/v1.0/me/messages'&&method==='POST'){
   state.created++;const data=JSON.parse(opt.body);state.draft={...data,from:{emailAddress:{address:personalMailbox}},id:'immutable-1',isDraft:true,changeKey:'rev-1',ccRecipients:[],bccRecipients:[]};
   if(lostPrepare)throw Error('lost prepare');return result({id:state.draft.id},201);
  }
  if(p==='/v1.0/me/messages/immutable-1/attachments'&&method==='POST'){const f=JSON.parse(opt.body);state.attachments.push({...f,id:'file-1',size:Buffer.from(f.contentBytes,'base64').length});state.draft.changeKey='rev-2';return result({},201);}
  if(p.startsWith('/v1.0/me/messages/immutable-1/attachments?$select='))return result({value:state.attachments.map(({id,name,size})=>({id,name,size}))});
  if(p==='/v1.0/me/messages/immutable-1/attachments/file-1')return result(state.attachments[0]);
  if(p==='/v1.0/me/messages/immutable-1?$select=changeKey')return result({changeKey:state.draft.changeKey});
  if(p==='/v1.0/me/messages/immutable-1')return result({...state.draft,...(mutate&&state.submitted===0&&rows.has('james:outlook:compose:'+personalMailbox+':immutable-1:review')?{subject:'EXTERNAL EDIT',changeKey:'rev-2'}:{})});
  if(p==='/v1.0/me/messages/immutable-1/send'&&method==='POST'){state.submitted++;state.sent=true;state.draft.isDraft=false;if(lostSend)throw Error('lost send');return result(null,202);}
  if(p==='/v1.0/me/messages/immutable-1?$select=isDraft,parentFolderId')return result({isDraft:!state.sent,parentFolderId:state.sent?'sent':'drafts'});
  if(p==='/v1.0/me/mailFolders/sentitems?$select=id')return result({id:'sent'});
  throw Error('unexpected Graph request '+p+' '+method);
 }
 const context=()=>openComposeContext({request,command});
 const build=async(approval='')=>{const c=await context();return controlledEmail({owner:'owner',store:durableStore(command),mailbox:c.mailbox,compose:b=>composeAction(b,c),approvedDigest:approval});};
 return {calls,state,rows,command,context,build};
}
test('actual existing OAuth context probe checks required scopes and mailbox, no compose writes',async()=>{
 const s=setup(),c=await s.context();assert.deepEqual(await composeAction({action:'verify'},c),{status:'authorized',mailbox:personalMailbox,permissions:{readWrite:true,send:true}});
 assert.equal(s.state.created,0);assert.equal(s.state.submitted,0);assert.equal(s.rows.size,0);
 await assert.rejects(setup({wrongMailbox:true}).context(),/PERSONAL_MAILBOX_REQUIRED/);
 await assert.rejects(setup({noSendScope:true}).context(),/MAIL_PERMISSION_REQUIRED/);
});
test('one exact self-owned provider draft, no send before separate approval, existing sender and durable restart',async()=>{
 const s=setup(),service=await s.build(),d=await service.review();assert.equal(d.state,'awaiting_approval');assert.equal(d.envelope.to,personalMailbox);assert.equal(d.envelope.sender.email,personalMailbox);
 await assert.rejects(service.prepare('wrong'),/SEPARATE_APPROVAL_REQUIRED/);await assert.rejects(service.prepare(exact()),/SEPARATE_APPROVAL_REQUIRED/);await assert.rejects(service.send(exact()),/SEPARATE_APPROVAL_REQUIRED/);assert.equal(s.state.created,0);
 const approved=await s.build(exact());const q=await Promise.allSettled([approved.prepare(exact()),approved.prepare(exact())]);assert.ok(q.some(x=>x.status==='fulfilled'));assert.equal(s.state.created,1);assert.equal(s.state.submitted,0);
 assert.equal(s.state.attachments[0].contentBytes,envelope().attachments[0].base64);
 assert.equal((await service.review()).state,'prepared');
 // A rebuilt service with a separately configured digest is the only path.
 const restart=await s.build(exact());await assert.rejects(restart.send('wrong'),/SEPARATE_APPROVAL_REQUIRED/);
 await Promise.allSettled([restart.send(exact()),restart.send(exact())]);assert.equal(s.state.submitted,1);assert.equal((await restart.status()).state,'sent');
 assert.equal((await (await s.build(exact())).send(exact())).state,'sent');assert.equal(s.state.submitted,1);assert.equal(s.state.created,1);
});
test('ambiguous provider create/submit never retries; reconcile submission from Sent Items only',async()=>{
 const a=setup({lostPrepare:true}),as=await a.build(exact());assert.equal((await as.prepare(exact())).state,'prepare_pending');assert.equal((await (await a.build(exact())).prepare(exact())).state,'prepare_pending');assert.equal(a.state.created,1);assert.equal(a.state.submitted,0);
 const b=setup({lostSend:true}),bs=await b.build(exact());await bs.prepare(exact());assert.equal((await bs.send(exact())).state,'confirmation_pending');assert.equal((await (await b.build(exact())).status()).state,'sent');assert.equal(b.state.submitted,1);
});
test('changed provider envelope after reviewed prep is rejected without submit',async()=>{
 const s=setup({mutate:true}),a=await s.build(exact());assert.equal((await a.prepare(exact())).state,'prepared');assert.equal((await a.send(exact())).state,'confirmation_pending');assert.equal(s.state.submitted,0);assert.equal((await a.send(exact())).state,'confirmation_pending');assert.equal(s.state.submitted,0);
});
test('controlled route guard denies production, fixture, unauthenticated and wrong-origin; no provider request before approved send',async()=>{
 const before={...process.env};process.env.JAMES_AUTH_EMAIL='owner@example.invalid';process.env.JAMES_SESSION_SECRET='fixture-secret-long-enough-for-auth-123456';process.env.JAMES_ALLOWED_HOSTS='private.example.invalid';
 try{
  const s=setup(),preview={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:require('../lib/routes/crm-email-preview-gate.js').branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled'};
  assert.ok(enabled(preview));assert.ok(!enabled({...preview,VERCEL_ENV:'production'}));assert.ok(!enabled({...preview,JAMES_CRM_OFFLINE_FIXTURE:'1'}));
  const session=auth.createSessionToken(process.env.JAMES_AUTH_EMAIL);
  const handler=createHandler({env:preview,open:s.context,execute:composeAction,command:s.command});
  const run=async(h,body,{cookie=true,origin='https://private.example.invalid'}={})=>{let status,payload;await h({method:'POST',body,headers:{host:'private.example.invalid',origin,...(cookie?{cookie:'__Host-james_session='+session}:{})}},{setHeader(){},status(n){status=n;return this;},json(v){payload=v;},end(){}});return {status,payload};};
  assert.equal((await run(createHandler({env:{...preview,VERCEL_ENV:'production'},open:s.context}),{action:'verify'})).status,404);
  assert.equal((await run(handler,{action:'verify'},{cookie:false})).status,401);
  assert.equal((await run(handler,{action:'verify'},{origin:'https://evil.invalid'})).status,403);
  assert.equal((await run(handler,{action:'send',digest:exact()})).status,403);
  assert.equal((await run(handler,{action:'reconcile',digest:exact()})).status,403);
  assert.equal((await run(handler,{action:'reconcile',digest:exact()},{cookie:false})).status,401);
  assert.equal((await run(handler,{action:'reconcile',digest:exact()},{origin:'https://evil.invalid'})).status,403);
  assert.equal(s.calls.length,0);
  assert.equal((await run(handler,{action:'review'})).payload.state,'awaiting_approval');
  assert.equal(s.state.created,0);
  assert.equal((await run(handler,{action:'verify'})).payload.status,'authorized');
  assert.equal((await run(handler,{action:'prepare',digest:exact()})).status,403);assert.equal(s.state.created,0);
  const approved=createHandler({env:{...preview,JAMES_CRM_CONTROLLED_APPROVAL:exact()},open:s.context,execute:composeAction,command:s.command});
  assert.equal((await run(approved,{action:'prepare',digest:exact()})).payload.state,'prepared');
  assert.equal((await run(handler,{action:'send',digest:exact()})).status,403);assert.equal(s.state.submitted,0);
 }finally{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);}
});
