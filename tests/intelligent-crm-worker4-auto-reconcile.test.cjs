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

async function lockOnly(f,id){return f.run(async({store})=>{let s=await store.load(id);const old=JSON.stringify(s);s.emailMode='now';const match=await store.prepare(s),digest=store.reviewHash(s,match);s.match=match;s.locked=true;s.authorization={digest,approvedRevision:s.rev,authorizedAt:new Date(NOW).toISOString()};await store.save(s,old);return s;});}
async function check(f,id,rev){return f.run(async({store})=>step(store,await store.load(id),'confirm-status',rev?{rev}:{}));}
test('status-only absent / preparing / prepared / prepare_pending writes no new task/contact/CRM receipts and no provider calls',async()=>{
 for(const state of [null,'preparing','prepared','prepare_pending']){
  const f=fixture(),id=await start(f);await arm(f,id);const s=await lockOnly(f,id);const i=plan(s).findIndex(a=>a.kind==='package'),op='now:'+id+':'+i;
  if(state)f.ledger.set('james:crm:controlled-visit-outlook:v1:'+id+':'+op,JSON.stringify({digest:require('../lib/customer-database/model.cjs').hash(plan(s)[i]),approval:s.authorization.digest,kind:'now',state,...(state==='prepared'?{provider:{id:'no-real-provider',revision:'a'.repeat(64)}}:{})}));
  const before=f.read().rows;const result=await check(f,id);assert.ok(!result.finished);assert.equal(f.provider.calls.length,0);assert.deepEqual(f.read().rows,before,`status-only ${state} must not write unrelated rows`);
 }
});
test('delayed confirmation only -> concurrent poll -> exactly one send, restart no duplicate',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);const p=await fields(f,id);const pending=await authorize(f,id,p);assert.ok(!pending.finished);assert.equal(f.provider.counts.sends,1);
 const u=await check(f,id);assert.ok(!u.finished);assert.equal(f.provider.counts.sends,1);
 await assert.rejects(check(f,id,'invalid'),/STALE/);f.provider.confirm();await Promise.allSettled([check(f,id),check(f,id)]);const s=await f.run(async({store})=>store.load(id));assert.ok(s.finished);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);assert.equal(f.read().rows.filter(([k])=>k.includes(':live-email:')).length,1);await assert.rejects(check(f,id),/STALE/);
});
test('unlocked or Wait visit cannot reconcile into provider calls, deferred Wait remains draft',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await assert.rejects(check(f,id),/STALE/);assert.equal(f.provider.calls.length,0);await authorize(f,id,await fields(f,id,true),true);await assert.rejects(check(f,id),/STALE/);await f.run(async({store})=>{const d=store.pending.find(id);assert.equal(d.status,'draft');const x=await store.pending.update(id,new URLSearchParams({cmd:'reconcile',rev:d.rev}));assert.equal(x.status,'draft');});assert.equal(f.provider.calls.length,0);
});
test('deferred authorized only status check after restart, no duplicate send',async()=>{
 const f=fixture({uncertain:true}),id=await start(f);await authorize(f,id,await fields(f,id,true),true);await arm(f,id,true);await f.run(async({store})=>{const d=store.pending.find(id);const x=await store.pending.update(id,new URLSearchParams({cmd:'send',rev:d.rev,digest:store.pending.digest(d)}));assert.equal(x.status,'uncertain');});assert.equal(f.provider.counts.sends,1);f.provider.confirm();await Promise.allSettled([0,1].map(()=>f.run(async({store})=>{const d=store.pending.find(id);await store.pending.update(id,new URLSearchParams({cmd:'reconcile',rev:d.rev}));})));await f.run(async({store})=>assert.equal(store.pending.find(id).status,'sent'));assert.equal(f.provider.counts.sends,1);
});
test('client automatic status script: bounded timers, status-only POST, revision propagation, reload only verified, stop on pagehide',async()=>{
 const vm=require('node:vm');const {script}=require('../lib/intelligent-crm/confirmation-poll.cjs');
 function browser(responses){const timers=[],requests=[],status={textContent:''},marker={dataset:{confirmStatus:'initial'}},events={},revInput={value:'initial'},doc={visibilityState:'visible',querySelector:q=>q==='[data-confirm-status]'?marker:status,querySelectorAll:()=>[revInput],addEventListener:(event,fn)=>events[event]=fn};let reloads=0;vm.runInNewContext(script(),{document:doc,window:{addEventListener:(event,fn)=>events[event]=fn},location:{pathname:'/crm/visit/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',reload:()=>reloads++},setTimeout:(fn,ms)=>{const t={fn,ms};timers.push(t);return t;},clearTimeout:t=>{const i=timers.indexOf(t);if(i>=0)timers.splice(i,1);},URLSearchParams,fetch:async(path,opts)=>{requests.push({path,opts});const result=responses.shift();return {ok:result.code===200,status:result.code,headers:{get:()=>result.mime||'application/json; charset=utf-8'},json:async()=>result.body};}});return {timers,requests,status,events,doc,revInput,reloads:()=>reloads,run:async()=>{const t=timers.shift();await t.fn();return t.ms;}};}
 const b=browser([{code:200,body:{rev:'r1',refresh:false}},{code:200,body:{rev:'r2',refresh:false}},{code:200,body:{rev:'r3',refresh:false}}]);assert.deepEqual([await b.run(),await b.run(),await b.run()],[1500,4000,10000]);assert.equal(b.timers.length,0);assert.equal(b.reloads(),0);assert.deepEqual(b.requests.map(r=>[r.path,r.opts.method,r.opts.credentials,r.opts.body.get('cmd'),r.opts.body.get('rev')]),[['/crm/visit/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','POST','same-origin','confirm-status','initial'],['/crm/visit/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','POST','same-origin','confirm-status','r1'],['/crm/visit/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','POST','same-origin','confirm-status','r2']]);assert.match(b.status.textContent,/still pending/);assert.equal(b.revInput.value,'r3');
 const ok=browser([{code:200,body:{rev:'done',refresh:true}}]);await ok.run();assert.equal(ok.reloads(),1);assert.equal(ok.timers.length,0);
 const stale=browser([{code:409}]);await stale.run();assert.equal(stale.timers.length,0);assert.match(stale.status.textContent,/latest saved visit/);
 const closed=browser([]);closed.events.pagehide();assert.equal(closed.timers.length,0);assert.equal(closed.requests.length,0);
 const hidden=browser([{code:200,body:{rev:'visible',refresh:false}}]);hidden.doc.visibilityState='hidden';await hidden.run();assert.equal(hidden.requests.length,0);hidden.doc.visibilityState='visible';await hidden.events.visibilitychange();await new Promise(resolve=>setImmediate(resolve));assert.equal(hidden.requests.length,1);assert.equal(hidden.revInput.value,'visible');
});
test('actual CRM route confirmation endpoint requires session + exact HTTPS origin + revision and returns status JSON, not send',async t=>{
 const base=require('node:path').resolve(__dirname,'..');const auth=require(base+'/lib/auth.js'),route=require(base+'/lib/routes/intelligent-crm.js');const prev={...process.env};Object.assign(process.env,{JAMES_AUTH_EMAIL:'qa@example.invalid',JAMES_SESSION_SECRET:SECRET,JAMES_ALLOWED_HOSTS:'qa.example.invalid'});t.after(()=>{for(const k of Object.keys(process.env))if(!(k in prev))delete process.env[k];Object.assign(process.env,prev);});
 const cookie='__Host-james_session='+auth.createSessionToken('qa@example.invalid');
 const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);const s=await authorize(f,id,await fields(f,id));
 async function call(rev,headers={},routeName='crm/visit/'+id){return f.run(async service=>{let code,body;const h={};const req={method:'POST',body:new URLSearchParams({cmd:'confirm-status',rev}).toString(),headers:{host:'qa.example.invalid',origin:'https://qa.example.invalid',cookie,'content-type':'application/x-www-form-urlencoded',...headers}};const res={setHeader:(k,v)=>h[k]=v,status:n=>{code=n;return res;},end:v=>{body=v;return res;},send:v=>{body=v;return res;},json:v=>{body=JSON.stringify(v);return res;}};await route.handler(req,res,routeName,service);return {code,body,h};});}
 const n=f.provider.calls.length;assert.equal((await call(s.rev,{cookie:''})).code,401);assert.equal((await call(s.rev,{origin:'https://evil.example.invalid'})).code,403);assert.equal((await call('invalid')).code,409);assert.equal(f.provider.calls.length,n);
 const first=await call(s.rev);assert.equal(first.code,200);assert.match(first.h['Content-Type'],/^application\/json/);assert.equal(JSON.parse(first.body).refresh,false);assert.equal(f.provider.counts.sends,1);
 f.provider.confirm();const last=await call(JSON.parse(first.body).rev);assert.equal(last.code,200);assert.equal(JSON.parse(last.body).refresh,true);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
});
test('Daily Briefing status marker targets only eligible armed visit, clears after status confirmation',async()=>{
 const base=require('node:path').resolve(__dirname,'..');const route=require(base+'/lib/routes/intelligent-crm.js');const f=fixture({uncertain:true}),id=await start(f);await arm(f,id);const view=()=>f.run(async service=>route.injectBriefing('<h3>Your Daily Briefing</h3>',{},service,'qa-nonce'));
 assert.doesNotMatch(await view(),/data-confirm-path/);await authorize(f,id,await fields(f,id));const pending=await view();assert.match(pending,new RegExp('data-confirm-path="/crm/visit/'+id+'"'));assert.match(pending,/<script nonce="qa-nonce">/);assert.equal(f.provider.counts.sends,1);f.provider.confirm();await check(f,id);assert.doesNotMatch(await view(),/data-confirm-path/);assert.equal(f.provider.counts.sends,1);
});
