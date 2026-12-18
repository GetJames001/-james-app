'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),auth=require('../lib/auth.js');
const {branch,isolated,enabled,allowed,misconfigured}=require('../lib/routes/crm-email-preview-gate.js');
const {createPage}=require('../lib/routes/crm-email-live-page.js');
const {envelope,exact,fixedAttachment}=require('../lib/intelligent-crm/controlled-email.cjs');
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled'};
process.env.JAMES_AUTH_EMAIL='qa-owner@example.invalid';
process.env.JAMES_SESSION_SECRET='only fictional controlled preview test secret 12345';
process.env.JAMES_ALLOWED_HOSTS='private.example.invalid';
const headers={host:'private.example.invalid',cookie:auth.SESSION_COOKIE+'='+auth.createSessionToken(process.env.JAMES_AUTH_EMAIL)};
function page(e=env,req={}){
 const response={code:200,headers:{},body:'',status(n){this.code=n;return this},setHeader(k,v){this.headers[k]=v},json(x){this.body=x;return this},send(x){this.body=x;return this},end(){return this}};
 createPage(e)({method:'GET',headers,...req},response);return response;
}
test('only exact preview branch exposes controlled route and no other live API',()=>{
 assert.ok(isolated(env));assert.ok(enabled(env));assert.ok(!misconfigured(env));assert.ok(misconfigured({...env,VERCEL_GIT_COMMIT_REF:'other'}));assert.ok(misconfigured({...env,VERCEL_GIT_COMMIT_REF:undefined}));assert.ok(!misconfigured({...env,VERCEL_ENV:'production'}));assert.ok(!enabled({...env,VERCEL_GIT_COMMIT_REF:'main'}));assert.ok(!enabled({...env,VERCEL_GIT_COMMIT_REF:'fix/calendar-refresh-diagnosis-20261031'}));assert.ok(!enabled({...env,VERCEL_ENV:'production'}));assert.ok(!enabled({...env,JAMES_CRM_OFFLINE_FIXTURE:'1'}));assert.ok(!enabled({...env,JAMES_CRM_CONTROLLED_EMAIL_TEST:undefined}));
 const login={matchLoginPoster:()=>false,matchLoginScene:()=>false};
 for(const route of ['api/microsoft/mail','api/microsoft/compose','api/google/events','api/customer-database','api/customer-activity','api/james/voice','crm/visit/123','api/james/speech'])assert.equal(!!allowed(route,login),false,route);
 for(const route of ['login','api/auth/login','api/auth/session','api/auth/logout','crm/email-test-live','api/microsoft/crm-email-test'])assert.equal(allowed(route,login),true,route);
});
test('live review is private GET-only and exact; no provider calls on page load',()=>{
 assert.equal(page({...env,VERCEL_GIT_COMMIT_REF:'other'}).code,404);assert.equal(page({...env,VERCEL_ENV:'production'}).code,404);assert.equal(page(env,{headers:{host:'private.example.invalid'}}).code,302);assert.equal(page(env,{method:'POST'}).code,405);
 const r=page();assert.equal(r.code,200);assert.match(r.headers['Cache-Control'],/no-store/);assert.match(r.headers['Content-Security-Policy'],/frame-ancestors 'none'/);assert.match(r.headers['Content-Security-Policy'],/connect-src 'self'/);
 for(const v of [envelope().sender.email,envelope().to,envelope().subject,envelope().body,fixedAttachment,exact()]) assert.ok(r.body.includes(v));
 assert.match(r.body,/No send authorization is configured/);
 assert.equal(page(env,{method:'HEAD'}).body,'');
});
function browser(e,answers){
 const html=page(e).body,script=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1],buttons={},calls=[],elements={status:{textContent:''}};
 for(const id of ['verify','prepare','reconcile','send','status-check'])elements[id]=buttons[id]={disabled:true,addEventListener(type,fn){this.click=fn}};
 vm.runInNewContext(script,{document:{getElementById:id=>elements[id]},fetch:async(url,opts)=>{const payload=JSON.parse(opts.body);assert.equal(url,'/api/microsoft/crm-email-test');assert.equal(payload.digest,exact());calls.push(payload.action);const a=answers[payload.action];return{ok:!!a,json:async()=>a||{error:'Unavailable'}}}});
 return{buttons,calls,status:elements.status};
}
const verified={status:'authorized',mailbox:envelope().sender.email,permissions:{readWrite:true,send:true}};
const reviewed=state=>({digest:exact(),state});
test('review page requires live permission and approval before any prepare or send; single send stays disabled',async()=>{
 const b=browser({...env,JAMES_CRM_CONTROLLED_APPROVAL:exact()},{verify:verified,review:reviewed('awaiting_approval'),prepare:reviewed('prepared'),send:reviewed('sent')});
 assert.deepEqual(b.calls,[]);assert.equal(b.buttons.prepare.disabled,true);assert.equal(b.buttons.send.disabled,true);await b.buttons.verify.click();assert.deepEqual(b.calls,['verify','review']);assert.equal(b.buttons.prepare.disabled,false);assert.equal(b.buttons.send.disabled,true);await b.buttons.prepare.click();assert.equal(b.buttons.send.disabled,false);await b.buttons.send.click();assert.equal(b.buttons.send.disabled,true);assert.equal(b.buttons.prepare.disabled,true);assert.match(b.status.textContent,/submission verified/);
});
test('absent approval, wrong permission, and uncertain send all leave sending disabled',async()=>{
 const a=browser(env,{verify:verified,review:reviewed('awaiting_approval')});await a.buttons.verify.click();assert.equal(a.buttons.prepare.disabled,true);assert.equal(a.buttons.send.disabled,true);
 const b=browser({...env,JAMES_CRM_CONTROLLED_APPROVAL:exact()},{verify:{...verified,permissions:{readWrite:false,send:true}}});await b.buttons.verify.click();assert.deepEqual(b.calls,['verify']);assert.equal(b.buttons.send.disabled,true);
 const c=browser({...env,JAMES_CRM_CONTROLLED_APPROVAL:exact()},{verify:verified,review:reviewed('prepared'),send:reviewed('confirmation_pending')});await c.buttons.verify.click();await c.buttons.send.click();assert.equal(c.buttons.send.disabled,true);assert.equal(c.buttons.prepare.disabled,true);assert.match(c.status.textContent,/No repeat send/);
});
test('uncertain preparation allows only existing draft verification, never a new draft or send until verified',async()=>{
 const b=browser({...env,JAMES_CRM_CONTROLLED_APPROVAL:exact()},{verify:verified,review:reviewed('prepare_pending'),reconcile:reviewed('prepared'),send:reviewed('sent')});
 await b.buttons.verify.click();assert.equal(b.buttons.prepare.disabled,true);assert.equal(b.buttons.reconcile.disabled,false);assert.equal(b.buttons.send.disabled,true);
 await b.buttons.reconcile.click();assert.equal(b.buttons.reconcile.disabled,true);assert.equal(b.buttons.send.disabled,false);
 await b.buttons.send.click();assert.equal(b.buttons.send.disabled,true);assert.deepEqual(b.calls,['verify','review','reconcile','send']);
});
