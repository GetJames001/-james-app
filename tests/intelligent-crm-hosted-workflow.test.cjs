'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {withState,key,enabled,allowedHost}=require('../lib/intelligent-crm/hosted-workflow.cjs');
const {branch}=require('../lib/routes/crm-email-preview-gate.js');
const {update}=require('../lib/intelligent-crm/field.cjs');
const {question}=require('../lib/intelligent-crm/field-dialog.cjs');
const {gunzipSync}=require('node:zlib');
const SECRET='fictional-session-secret-0123456789-abc';
const NOW=Date.parse('2026-12-17T18:00:00Z');
const contact='Tony Ellis, Site Manager at 546 Goat Herders. 123 Main Street, Las Vegas, NV 89167. Email: tony@example.invalid.';
const narrative='Tony wants a generator service quote. I need to inspect the generator before preparing pricing. Send an email asking when he is available for a site visit.';
function fakeKV(){let value=null;let calls=0;const command=async args=>{calls++;assert.equal(args[0]==='GET'?args[1]:args[3],key);if(args[0]==='GET')return value;assert.equal(args[0],'EVAL');const [,script,count,k,mode,before,after]=args;assert.equal(count,1);if(mode==='absent'?value!==null:value!==before)return 0;value=after;return 1;};return {command,read:()=>value?JSON.parse(gunzipSync(Buffer.from(value,'base64'))):null,calls:()=>calls};}
const run=(kv,work)=>withState(kv.command,SECRET,work,()=>NOW);
async function step(store,s,cmd,fields={}){await update(store,s,new URLSearchParams({cmd,rev:s.rev,...fields}));return store.load(s.id);}
async function visit(kv,wait=false){
 const id=await run(kv,async({store})=>(await store.create()).id);
 await run(kv,async({store})=>step(store,await store.load(id),'next',{text:contact}));
 await run(kv,async({store})=>step(store,await store.load(id),'next',{text:narrative}));
 await run(kv,async({store})=>{const s=await store.load(id);assert.equal(question(s),'review');return step(store,s,'compose:edit');});
 await run(kv,async({store})=>step(store,await store.load(id),'compose:next',{composeTo:'tony@example.invalid',composeSubject:wait?'Deferred inspection':'Immediate inspection',composeBody:'Hi Tony,\n\nPlease share your availability.\n\nFictional Salesperson',composeFiles:JSON.stringify([{name:'test.txt',base64:Buffer.from('Fictional leave-behind').toString('base64')}])}));
 const authorized=await run(kv,async({store})=>{const s=await store.load(id);const candidate={...s,emailMode:wait?'wait':'now'};return step(store,s,wait?'authorize:wait':'authorize',{[wait?'waitHash':'reviewHash']:store.reviewHash(candidate,await store.prepare(candidate))});});
 assert.equal(authorized.finished,true);
 return id;
}
test('hosted QA exact branch, runtime, flag and host only',()=>{
 const good={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled',VERCEL_URL:'private.vercel.app'};
 assert.equal(enabled(good),true);assert.equal(allowedHost({headers:{host:'private.vercel.app'}},good),true);assert.equal(allowedHost({headers:{host:'www.getjames.ai'}},good),false);
 for(const change of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{JAMES_CRM_CONTROLLED_EMAIL_TEST:'disabled'},{JAMES_CRM_OFFLINE_FIXTURE:'1'},{VERCEL:'0'}])assert.equal(enabled({...good,...change}),false);
});
test('fresh isolated request on every step persists exact Send Now, Wait, attachment, deferred explicit send and repeat identity',async()=>{
 const kv=fakeKV(),immediate=await visit(kv),before=kv.read();
 assert.equal(before.provider.counts.sends,1);assert.equal(before.provider.counts.creates,1);assert.equal(before.provider.drafts[0][1].files[0].name,'test.txt');
 await run(kv,async({store})=>{const s=await store.load(immediate);assert.equal(s.finished,true);await store.executeAuthorized(s);});assert.equal(kv.read().provider.counts.sends,1);
 const deferred=await visit(kv,true);assert.equal(kv.read().provider.counts.sends,1);assert.equal(kv.read().provider.counts.creates,1);
 await run(kv,async({store})=>{const d=store.pending.find(deferred);assert.equal(d.status,'draft');assert.equal(d.envelope.attachments[0].name,'test.txt');await store.pending.update(deferred,new URLSearchParams({cmd:'remind',rev:d.rev}));});
 assert.equal(kv.read().provider.counts.sends,1);
 await run(kv,async({store})=>{const d=store.pending.find(deferred);const sent=await store.pending.update(deferred,new URLSearchParams({cmd:'send',rev:d.rev,digest:store.pending.digest(d)}));assert.equal(sent.status,'simulated');});
 const end=kv.read();assert.equal(end.provider.counts.sends,2);assert.equal(end.provider.counts.creates,2);assert.equal(end.rows.filter(([k])=>k.includes(':employer-contact:')).length,1);
 assert.equal(end.rows.filter(([k])=>k.includes(':simulated-email:')).length,1);assert.equal(end.rows.filter(([k])=>k.includes(':simulated-deferred-email:')).length,1);
});
test('simultaneous snapshots cannot overwrite newer saved visit; no real provider access',async()=>{
 const kv=fakeKV();await run(kv,async()=>{});let release;const barrier=new Promise(r=>release=r);
 const first=run(kv,async({store})=>{await store.create();await barrier;});
 const second=await run(kv,async({store})=>(await store.create()).id);release();await assert.rejects(first,/QA_CONCURRENT_CHANGE/);
 await run(kv,async({store})=>{assert.equal(store.all().length,1);assert.equal(store.all()[0].id,second);});
});
test('storage read/write failure cannot report success; no external email',async()=>{
 const kv=fakeKV();await run(kv,async()=>{});let worked=false;await assert.rejects(withState(async a=>a[0]==='GET'?kv.command(a):0,SECRET,async({store})=>{await store.create();worked=true;}),/QA_CONCURRENT_CHANGE/);assert.equal(worked,true);await run(kv,async({store})=>assert.equal(store.all().length,0));
});
test('non-fictional recipient is rejected before committing to hosted snapshot',async()=>{
 const kv=fakeKV(),id=await run(kv,async({store})=>(await store.create()).id);
 await assert.rejects(run(kv,async({store})=>step(store,await store.load(id),'next',{text:contact.replace('tony@example.invalid','tony@example.com')})),/Use fictional contact/);
 await run(kv,async({store})=>assert.ok(!(await store.load(id)).person));
});
test('hosted route checks session, origin, and buffered durable response; actual Vercel parsed form shape',async t=>{
 const kv=fakeKV(),original=global.fetch,prev={...process.env},hostname='fictional-preview.vercel.app';
 Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled',VERCEL_URL:hostname,JAMES_SESSION_SECRET:SECRET,JAMES_AUTH_EMAIL:'qa@example.invalid',KV_REST_API_URL:'https://storage.example.invalid',KV_REST_API_TOKEN:'fake'});
 delete process.env.JAMES_CRM_OFFLINE_FIXTURE;
 global.fetch=async(url,opts)=>{assert.equal(url,'https://storage.example.invalid');const result=await kv.command(JSON.parse(opts.body));return {ok:true,json:async()=>({result})};};
 t.after(()=>{global.fetch=original;for(const k of Object.keys(process.env))if(!(k in prev))delete process.env[k];Object.assign(process.env,prev);});
 const auth=require('../lib/auth.js'),route=require('../lib/routes/crm-hosted-workflow.js');
 const cookie='__Host-james_session='+auth.createSessionToken('qa@example.invalid');
 function req(method,body,opts={}){return {method,body,headers:{host:hostname,cookie,origin:'https://'+hostname,'content-type':'application/x-www-form-urlencoded',...opts}};}
 async function call(routeName,r){const headers={};let status,body;const res={setHeader:(k,v)=>headers[k]=v,status:n=>{status=n;return res;},end:v=>{body=v;return res;},send:v=>{body=v;return res;},json:v=>{body=JSON.stringify(v);return res;}};await route.handler(r,res,routeName);return {headers,status,body};}
 assert.equal((await call('crm',req('GET',null,{cookie:''}))).status,302);assert.equal(kv.calls(),0);
 assert.equal((await call('crm',req('POST',{cmd:'new'},{origin:'https://evil.example.invalid'}))).status,403);assert.equal(kv.calls(),0);
 assert.equal((await call('crm',req('GET',null,{host:'www.getjames.ai'}))).status,404);
 assert.equal((await call('api/microsoft/crm-email-test',req('POST',{}))).status,404);
 const entry=await call('crm',req('GET'));assert.equal(entry.status,200);assert.match(entry.body,/New Contact or Drop-In/);
 const newVisit=await call('crm',req('POST',{cmd:'new'}));assert.equal(newVisit.status,303);
 const visitRoute=newVisit.headers.Location.slice(1);
 const found=await call(visitRoute,req('GET'));assert.equal(found.status,200);assert.match(found.body,/Who did you meet/);
 const revision=found.body.match(/name="rev" value="([^"]+)"/)[1];
 const saved=await call(visitRoute,req('POST',{cmd:'draft',rev:revision,text:contact}));assert.equal(saved.status,200);assert.equal(saved.headers['Content-Type'],'text/plain; charset=utf-8');assert.match(saved.body,/^[a-f0-9-]{36}$/);
 const advanced=await call(visitRoute,req('POST',{cmd:'next',rev:saved.body,text:contact}));assert.equal(advanced.status,303);
 assert.match((await call(visitRoute,req('GET'))).body,/What happened today/);
 assert.equal((await call(visitRoute,req('POST',{cmd:'confirm-status',rev:saved.body},{origin:'https://evil.example.invalid'}))).status,403);
 assert.equal((await call(visitRoute,req('POST',{cmd:'confirm-status',rev:saved.body}))).status,409);
 assert.equal((await call(visitRoute,req('POST',{cmd:'confirm-status',rev:saved.body},{cookie:''}))).status,401);
 assert.equal((await call('',req('GET'))).status,200);
});
