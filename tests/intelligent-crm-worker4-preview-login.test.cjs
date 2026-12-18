'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const auth=require('../lib/auth.js');
const {branch}=require('../lib/routes/crm-email-preview-gate.js');
const {createPage}=require('../lib/routes/crm-email-preview-login.js');
const {createHandler}=require('../lib/routes/crm-email-test.js');
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:branch,JAMES_CRM_CONTROLLED_EMAIL_TEST:'enabled'};
const host='private-qa.example.invalid',identity='fictional-owner@example.invalid';
process.env.JAMES_AUTH_EMAIL=identity;
process.env.JAMES_SESSION_SECRET='only disposable fake preview-login auth secret';
process.env.JAMES_ALLOWED_HOSTS=host;
const cookie=()=>auth.SESSION_COOKIE+'='+auth.createSessionToken(identity);
function response(){return {code:200,headers:{},body:null,status(n){this.code=n;return this},setHeader(k,v){this.headers[k]=v},json(x){this.body=x;return this},send(x){this.body=x;return this},end(){return this}};}
function page(e=env,req={}){
 const res=response();createPage(e)({method:'GET',headers:{host},...req},res);return res;
}
test('dedicated login is exact branch only; unauthenticated GET private, existing session goes only to controlled page',()=>{
 for(const e of [{...env,VERCEL_ENV:'production'},{...env,VERCEL_GIT_COMMIT_REF:'main'},{...env,VERCEL_GIT_COMMIT_REF:undefined},{...env,JAMES_CRM_CONTROLLED_EMAIL_TEST:undefined},{...env,JAMES_CRM_OFFLINE_FIXTURE:'1'}])assert.equal(page(e).code,404);
 assert.equal(page(env,{headers:{host:'other.example.invalid'}}).code,403);
 const r=page();assert.equal(r.code,200);assert.match(r.headers['Cache-Control'],/no-store/);assert.equal(r.headers['Referrer-Policy'],'same-origin');assert.match(r.headers['Content-Security-Policy'],/default-src 'none'/);assert.match(r.headers['Content-Security-Policy'],/connect-src 'self'/);assert.match(r.headers['Content-Security-Policy'],/frame-ancestors 'none'/);assert.match(r.headers['Content-Security-Policy'],/form-action 'none'/);
 assert.match(r.body,/name="password" autocomplete="current-password"/);
 assert.doesNotMatch(r.body,/localStorage|sessionStorage|fetch\('\/'\s*[,)]/);
 assert.doesNotMatch(r.body,/<script[^>]+src=|<link[^>]+href=/);
 assert.equal(page(env,{method:'HEAD'}).body,null);
 assert.equal(page(env,{method:'POST'}).code,405);
 const signed=page(env,{headers:{host,cookie:cookie()},query:{review:'f'.repeat(64),redirect:'https://wrong.example.invalid'}});
 assert.equal(signed.code,302);assert.equal(signed.headers.Location,'/crm/email-test-live');
});
function browser(answers){
 const script=page().body.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
 const requests=[],redirects=[],elements={login:{addEventListener(type,fn){assert.equal(type,'submit');this.submit=fn}},email:{value:identity},password:{value:'just-a-fake-password'},submit:{disabled:false},message:{textContent:''}};
 vm.runInNewContext(script,{document:{getElementById:id=>elements[id]},location:{replace:path=>redirects.push(path)},fetch:async(path,opts)=>{
  requests.push({path,method:opts.method,credentials:opts.credentials,cache:opts.cache,body:opts.body});
  const a=answers.shift();if(!a)throw Error('unexpected call');return {ok:a.ok,json:async()=>a.json};
 }});
 return {elements,requests,redirects,submit:()=>elements.login.submit({preventDefault(){}})};
}
test('no request until explicit login; successful existing auth and cookie-session verification navigate directly, not app HTML handoff',async()=>{
 const b=browser([{ok:true,json:{ok:true}},{ok:true,json:{ok:true,expiresAt:123}}]);
 assert.deepEqual(b.requests,[]);assert.deepEqual(b.redirects,[]);
 await b.submit();assert.deepEqual(b.requests.map(x=>x.path),['/api/auth/login','/api/auth/session']);
 assert.equal(b.requests[0].method,'POST');assert.deepEqual(JSON.parse(b.requests[0].body),{email:identity,password:'just-a-fake-password'});
 assert.equal(b.requests[1].method,'GET');
 for(const req of b.requests){assert.equal(req.credentials,'same-origin');assert.equal(req.cache,'no-store');}
 assert.equal(b.elements.password.value,'');assert.deepEqual(b.redirects,['/crm/email-test-live']);
});
test('failed credentials, malformed success and missing session do not redirect or invoke provider',async()=>{
 for(const replies of [[{ok:false,json:{ok:false}}],[{ok:true,json:{ok:false}}],[{ok:true,json:{ok:true}},{ok:false,json:{ok:false}}],[{ok:true,json:{ok:true}},{ok:true,json:{ok:false}}]]){
  const b=browser(replies);await b.submit();assert.deepEqual(b.redirects,[]);assert.equal(b.elements.password.value,'');assert.equal(b.elements.submit.disabled,false);assert.match(b.elements.message.textContent,/Unable to sign in/);
  assert.ok(b.requests.every(x=>['/api/auth/login','/api/auth/session'].includes(x.path)));
 }
});
test('controlled API on wrong/missing branch denies ALL actions before opening provider or touching KV',async()=>{
 for(const e of [{...env,VERCEL_GIT_COMMIT_REF:'other'},{...env,VERCEL_GIT_COMMIT_REF:undefined},{...env,VERCEL_ENV:'production'}]){
  const calls=[];const handler=createHandler({env:e,open:async()=>{calls.push('open');throw Error('blocked')},execute:async()=>{calls.push('execute');throw Error('blocked')},command:async()=>{calls.push('kv');throw Error('blocked')}});
  for(const action of ['review','verify','status','prepare','send']){
   const res=response();await handler({method:'POST',headers:{host,origin:'https://'+host,cookie:cookie()},body:{action}},res);
   assert.equal(res.code,404);
  }
  assert.deepEqual(calls,[]);
 }
});
