'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {withState,key}=require('../lib/intelligent-crm/hosted-workflow.cjs');
const {runtime,approvalKey}=require('../lib/intelligent-crm/live-visit-outlook.cjs');
const {personalMailbox}=require('../lib/microsoft/compose.js');
const {update}=require('../lib/intelligent-crm/field.cjs');
const {plan,question}=require('../lib/intelligent-crm/field-dialog.cjs');
const {attention}=require('../lib/intelligent-crm/commitment-attention.cjs');
const {render}=require('../lib/intelligent-crm/field-view.cjs');
const {outlookEmulator}=require('./helpers/crm-outlook-emulator.cjs');
const {gunzipSync}=require('node:zlib');
const SECRET='fictional-session-secret-0123456789-abc',NOW=Date.parse('2026-12-17T18:00:00Z');
const notes='Tony wants a generator service quote. I need to inspect the generator before preparing pricing. Send him an email asking when he is available for a site visit.';
const contact='Tony Ellis, Site Manager at 546 Goat Herders. 123 Main Street, Las Vegas, NV 89167. Email: tony@example.invalid.';
function fixture(options={}){
 let value=null,failSnapshot=false,failAfterSend=false,config=null;const ledger=new Map();
 const read=()=>value?JSON.parse(gunzipSync(Buffer.from(value,'base64'))):null;
 const snapshotCommand=async a=>{
  if(a[0]==='GET'){assert.equal(a[1],key);return value;}
  const [,script,count,k,mode,before,after]=a;assert.equal(count,1);assert.equal(k,key);
  if(failSnapshot||failAfterSend&&provider.counts.sends)return 0;
  if(mode==='absent'?value!==null:value!==before)return 0;value=after;return 1;
 };
 const command=async(...args)=>{
  if(args[0]==='GET')return ledger.get(args[1])??null;
  const [,script,count,k,mode,before,after]=args;
  assert.equal(count,'1');assert.match(k,/^james:crm:controlled-visit-outlook:v1:/);
  if(mode==='absent'?ledger.has(k):ledger.get(k)!==before)return 0;
  ledger.set(k,after);return 1;
 };
 const provider=outlookEmulator({...options,allowSelf:true,onProviderCall:(u,m)=>{
  const durable=read();
  const s=durable.rows.map(([k,v])=>JSON.parse(v)).find(x=>x.id===config.id&&x.authorization);
  assert.ok(s?.locked,'Approved visit must be durable before OAuth or Graph');
  if(u.pathname.endsWith('/messages')&&m==='POST')assert.ok([...ledger.values()].some(v=>JSON.parse(v).state==='preparing'));
  if(u.pathname.endsWith('/send')&&m==='POST')assert.ok([...ledger.values()].some(v=>JSON.parse(v).state==='dispatching'));
 }});
 const run=work=>withState(snapshotCommand,SECRET,work,()=>NOW,config);
 return {run,read,ledger,provider,configure:(id,approved='')=>{config={id,approved,command,open:provider.open};},failSnapshot:v=>failSnapshot=v,failAfterSend:v=>failAfterSend=v};
}
async function step(store,s,cmd,fields={}){await update(store,s,new URLSearchParams({cmd,rev:s.rev,...fields}));return store.load(s.id);}
async function start(f,self=true){
 const id=await f.run(async({store})=>(await store.create()).id);
 if(self)f.configure(id);
 const p=self?'Fictional Tester, Site Manager at Fictional QA Company. 123 Main Street, Las Vegas, NV 89167. Email: '+personalMailbox+'.':contact;
 await f.run(async({store})=>step(store,await store.load(id),'next',{text:p}));
 await f.run(async({store})=>step(store,await store.load(id),'next',{text:notes}));
 await f.run(async({store})=>{const s=await store.load(id);assert.equal(question(s),'review');return step(store,s,'compose:edit');});
 await f.run(async({store})=>step(store,await store.load(id),'compose:next',{composeTo:self?personalMailbox:'tony@example.invalid',composeSubject:'Controlled CRM visit test',composeBody:'Hi,\n\nFictional inspection test only.\n\nJames',composeFiles:JSON.stringify([{name:'test.txt',base64:Buffer.from('Fictional test only').toString('base64')}])}));
 return id;
}
async function arm(f,id,wait=false){
 const info=await f.run(async({store})=>{const s=await store.load(id);if(wait){const d=store.pending.find(id);return {operationId:'deferred:'+id,envelope:d.envelope};}const items=plan({...s,emailMode:'now'}),index=items.findIndex(a=>a.kind==='package');return {operationId:'now:'+id+':'+index,envelope:items[index]};});
 f.configure(id,approvalKey(info.operationId,info.envelope));
}
async function fields(f,id,wait=false){return f.run(async({store})=>{const s=await store.load(id),c={...s,emailMode:wait?'wait':'now'};return {rev:s.rev,[wait?'waitHash':'reviewHash']:store.reviewHash(c,await store.prepare(c))};});}
const authorize=(f,id,p,wait=false)=>f.run(async({store})=>step(store,await store.load(id),wait?'authorize:wait':'authorize',p));
test('only exact configured preview self-test activates live adapter',()=>{
 const env={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:require('../lib/routes/crm-email-preview-gate.js').branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled',JAMES_CRM_LIVE_VISIT_ID:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'};
 assert.ok(runtime(env));for(const x of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{JAMES_CRM_LIVE_VISIT_ID:''},{JAMES_CRM_OFFLINE_FIXTURE:'1'}])assert.equal(runtime({...env,...x}),null);
});
test('exact owner approval + durable snapshot + independent provider claim precede one send; concurrent replay/restart',async()=>{
 const f=fixture(),id=await start(f);
 await assert.rejects(fields(f,id),/controlled self-email approval/);assert.equal(f.provider.calls.length,0);
 await arm(f,id);const p=await fields(f,id);
 await assert.rejects(authorize(f,id,{...p,reviewHash:'forged'}),/STALE/);assert.equal(f.provider.calls.length,0);
 await Promise.allSettled([authorize(f,id,p),authorize(f,id,p)]);
 const s=await f.run(async({store})=>store.load(id));assert.ok(s.finished);assert.equal(f.provider.counts.creates,1);assert.equal(f.provider.counts.sends,1);
 const rows=await f.run(async({store})=>store.rows(s));assert.equal(rows.find(x=>x.kind==='package').receipt.mailDelivery,'provider-confirmed');
 assert.match(render({s,rows,nonce:'qa',done:()=>false}),/Customer email — Sent · Outlook Sent Items verified/);
 assert.equal(f.read().rows.filter(([k])=>k.includes(':live-email:')).length,1);
 assert.equal(f.read().rows.filter(([k])=>k.includes(':simulated-email:')).length,0);
 await f.run(async({store})=>store.executeAuthorized(await store.load(id)));assert.equal(f.provider.counts.sends,1);
});
test('snapshot CAS fails before live effect; later successful approved submit',async()=>{
 const f=fixture(),id=await start(f);await arm(f,id);const p=await fields(f,id);
 f.failSnapshot(true);await assert.rejects(authorize(f,id,p),/QA_CONCURRENT_CHANGE/);assert.equal(f.provider.calls.length,0);assert.equal(f.ledger.size,0);
 f.failSnapshot(false);await authorize(f,id,p);assert.equal(f.provider.counts.sends,1);
});
test('snapshot loss after successful provider submission reconciles same immutable ID, never sends again',async()=>{
 const f=fixture(),id=await start(f);await arm(f,id);const p=await fields(f,id);
 f.failAfterSend(true);await assert.rejects(authorize(f,id,p),/QA_CONCURRENT_CHANGE/);
 assert.equal(f.provider.counts.sends,1);f.failAfterSend(false);
 const s=await f.run(async({store})=>step(store,await store.load(id),'resume'));assert.ok(s.finished);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
});
test('uncertain provider response never resends; status only until readback',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);
 const s=await authorize(f,id,await fields(f,id));assert.equal(s.finished,undefined);assert.equal(f.provider.counts.sends,1);
 const rows=await f.run(async({store})=>store.rows(s));assert.equal(rows.find(x=>x.kind==='package').state,'pending');
 f.provider.confirm();const done=await f.run(async({store})=>step(store,await store.load(id),'resume'));assert.ok(done.finished);assert.equal(f.provider.counts.sends,1);
});
test('Wait, reminder and unapproved deferred send never connect; exact later approval sends once',async()=>{
 const f=fixture(),id=await start(f);await authorize(f,id,await fields(f,id,true),true);assert.equal(f.provider.calls.length,0);
 const send=()=>f.run(async({store})=>{const d=store.pending.find(id);return store.pending.update(id,new URLSearchParams({cmd:'send',rev:d.rev,digest:store.pending.digest(d)}));});
 await f.run(async({store})=>{const d=store.pending.find(id);return store.pending.update(id,new URLSearchParams({cmd:'remind',rev:d.rev}));});
 await assert.rejects(send(),/controlled self-email approval/);assert.equal(f.provider.calls.length,0);
 await arm(f,id,true);await Promise.allSettled([send(),send()]);assert.equal(f.provider.counts.sends,1);
 await f.run(async({store})=>assert.equal(store.pending.find(id).status,'sent'));
});
test('repeat Tony visits group matching commitments only, all distinct visits/receipts remain',async()=>{
 const f=fixture();
 for(let i=0;i<3;i++){const id=await start(f,false);await authorize(f,id,await fields(f,id));}
 await f.run(async({store})=>{const rows=attention(store);assert.equal(rows.length,2);assert.deepEqual(rows.map(x=>x.members.length),[3,3]);assert.equal(store.all().filter(s=>s.finished).length,3);for(const s of store.all())assert.ok((await store.rows(s)).every(r=>r.state==='verified'));});
});
test('separate contacts, sites, appointment options and unfinished drafts remain visible; all grouped members retain links',async()=>{
 const f=fixture(),id=await start(f,false);await authorize(f,id,await fields(f,id));
 await f.run(async({store})=>{
  const s=await store.load(id),copy=(suffix,mutate)=>{const v=structuredClone(s);v.id='visit-'+suffix;mutate(v);return v;};
  const same=copy('same',v=>{v.notes+=' Follow-up visit.';}),site=copy('site',v=>{v.person.site='999 Main Street';}),contact=copy('contact',v=>{v.person.name='Other Contact';v.person.email='other@example.invalid';}),options=copy('options',v=>{v.availability='Tuesday at 10 a.m.';}),draft=copy('draft',v=>{v.finished=false;v.locked=false;});
  const all=[s,same,site,contact,options,draft],fake={all:()=>all,done:()=>false,pending:{all:()=>[]}};
  const before=JSON.stringify(all),rows=attention(fake);
  assert.equal(rows.filter(x=>x.label.includes('Site inspection')).length,4);
  assert.equal(rows.filter(x=>x.label.includes('Generator quote')).length,3);
  assert.ok(rows.some(x=>x.label.startsWith('Resume Draft')));
  const html=require('../lib/routes/intelligent-crm.js').injectBriefing('<h3>Your Daily Briefing</h3>',{}, {store:fake});
  assert.match(html,/related visits/);assert.match(html,/visit-same/);assert.match(html,/Follow-up visit/);
  assert.equal(JSON.stringify(all),before);
 });
});
test('lost draft creation or corrupt attachment remains unresolved and cannot create/send again',async()=>{
 for(const options of [{lostPrepare:true},{badAttachment:true},{wrongScope:true}]){
  const f=fixture(options),id=await start(f);await arm(f,id);
  const s=await authorize(f,id,await fields(f,id));assert.ok(!s.finished);
  const count=f.provider.counts.creates;
  await f.run(async({store})=>step(store,await store.load(id),'resume'));
  assert.equal(f.provider.counts.sends,0);assert.equal(f.provider.counts.creates,count);
 }
});
test('automatic reconciliation checks only existing provider receipt, persists verified completion across restart',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);
 const s=await authorize(f,id,await fields(f,id));assert.ok(!s.finished);
 const initialCalls=f.provider.calls.length;
 const pending=await f.run(async({store})=>step(store,await store.load(id),'confirm-status'));
 assert.ok(!pending.finished);assert.equal(f.provider.counts.sends,1);
 assert.ok(f.provider.calls.length>initialCalls);
 assert.match(render({s:pending,rows:await f.run(({store})=>store.rows(pending)),nonce:'qa',done:()=>false}),/data-confirm-status=/);
 f.provider.confirm();
 const confirmed=await f.run(async({store})=>step(store,await store.load(id),'confirm-status'));
 assert.equal(confirmed.finished,true);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
 assert.doesNotMatch(render({s:confirmed,rows:await f.run(({store})=>store.rows(confirmed)),nonce:'qa',done:()=>false}),/data-confirm-status=/);
 await f.run(async({store})=>assert.ok((await store.rows(await store.load(id))).every(r=>r.state==='verified')));
});
test('automatic status check with no existing eligible provider operation never dispatches',async()=>{
 const f=fixture({lostPrepare:true}),id=await start(f);await arm(f,id);
 const s=await authorize(f,id,await fields(f,id));assert.ok(!s.finished);
 const [[k,raw]]=f.ledger.entries(),record=JSON.parse(raw),before=f.provider.calls.length;
 for(const state of ['prepare_pending','preparing','prepared',null]){
  if(state)f.ledger.set(k,JSON.stringify({...record,state}));else f.ledger.delete(k);
  const after=await f.run(async({store})=>step(store,await store.load(id),'confirm-status'));
  assert.ok(!after.finished);assert.equal(f.provider.calls.length,before);assert.equal(f.provider.counts.sends,0);
 }
});
test('automatic status check cannot authorize a draft or a Wait email',async()=>{
 const f=fixture(),id=await start(f);await arm(f,id);
 await assert.rejects(f.run(async({store})=>step(store,await store.load(id),'confirm-status')),/STALE/);
 assert.equal(f.provider.calls.length,0);
 await authorize(f,id,await fields(f,id,true),true);
 const d=await f.run(({store})=>store.pending.find(id));assert.equal(d.status,'draft');
 await f.run(({store})=>store.pending.update(id,new URLSearchParams({cmd:'reconcile',rev:d.rev})));
 assert.equal(f.provider.calls.length,0);
});
test('deferred pending mail status-only readback never resends',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);
 await authorize(f,id,await fields(f,id,true),true);await arm(f,id,true);
 const d=await f.run(async({store})=>{const d=store.pending.find(id);return store.pending.update(id,new URLSearchParams({cmd:'send',rev:d.rev,digest:store.pending.digest(d)}));});
 assert.ok(['authorized','uncertain'].includes(d.status));assert.equal(f.provider.counts.sends,1);
 assert.match(require('../lib/intelligent-crm/pending-email-view.cjs').render(d,'x','qa'),/data-confirm-status=/);
 f.provider.confirm();
 const confirmed=await f.run(({store})=>{const d=store.pending.find(id);return store.pending.update(id,new URLSearchParams({cmd:'reconcile',rev:d.rev}));});
 assert.equal(confirmed.status,'sent');assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
});
test('return to Daily Briefing exposes only exact already-authorized operation for status check',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);
 const briefing=()=>f.run(c=>require('../lib/routes/intelligent-crm.js').injectBriefing('<h3>Your Daily Briefing</h3>',{},c,'nonce'));
 assert.doesNotMatch(await briefing(),/data-confirm-status=/);assert.equal(f.provider.calls.length,0);
 await authorize(f,id,await fields(f,id));const before=f.provider.calls.length;
 assert.match(await briefing(),new RegExp('data-confirm-path="/crm/visit/'+id+'"'));
 assert.equal(f.provider.calls.length,before);
 f.provider.confirm();await f.run(async({store})=>step(store,await store.load(id),'confirm-status'));
 assert.doesNotMatch(await briefing(),/data-confirm-status=/);assert.equal(f.provider.counts.sends,1);
});
