'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const receiver=require('../lib/routes/attention-background.js');
const worker=require('../mail-monitor-worker/api/check.js');
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
const now=1793960000000;
const env={JAMES_MAIL_BACKGROUND_ENABLED:'true',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'fix/calendar-refresh-diagnosis-20261031',VERCEL_BRANCH_URL:receiver.HOST,JAMES_MAIL_WORKER_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'})};
function response(){return {code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};}
function request(nonce='a'.repeat(64),time=String(now/1000)){return {method:'POST',headers:{host:receiver.HOST,'content-type':'application/json','x-james-worker-time':time,'x-james-worker-nonce':nonce,authorization:'JamesWorker '+crypto.sign(null,Buffer.from(receiver.canonical(time,nonce)),privateKey).toString('base64url')},query:{},body:{}};}
test('receiver defaults off and rejects production without reading mail',async()=>{for(const config of [{},{...env,VERCEL_ENV:'production'}]){let ran=false;const res=response();await receiver.createHandler({env:config,run:async()=>{ran=true;}})(request(),res);assert.equal(res.code,404);assert.equal(ran,false);}});
test('receiver rejects expired, invalid signatures and injected payload before store access',async()=>{for(const mutate of [r=>r.headers['x-james-worker-time']='1000000000',r=>r.headers.authorization='JamesWorker '+'x'.repeat(86),r=>r.body={account:'other'}]){const req=request();mutate(req);const res=response();let accessed=false;await receiver.createHandler({env,now:()=>now,command:async()=>{accessed=true;}})(req,res);assert.ok([400,401].includes(res.code));assert.equal(accessed,false);}});
test('valid request runs once; replay rejected; lock released with matching nonce',async()=>{const used=new Set(),commands=[];let runs=0;const handler=receiver.createHandler({env,now:()=>now,identity:()=> 'synthetic-owner',log:()=>{},command:async c=>{commands.push(c);if(c[0]==='EVAL')return 1;if(used.has(c[1]))return null;used.add(c[1]);return 'OK';},run:async()=>{runs++;return {partial:false};}});let res=response();await handler(request(),res);assert.equal(res.code,200);assert.deepEqual(res.body,{ok:true,partial:false});res=response();await handler(request(),res);assert.equal(res.code,409);assert.equal(runs,1);assert.ok(commands.some(c=>c[0]==='EVAL'&&c.at(-1)==='a'.repeat(64)));});
test('overlap skipped and provider failure never leaks details',async()=>{for(const lockBusy of [true,false]){let count=0;const res=response();await receiver.createHandler({env,now:()=>now,identity:()=> 'synthetic-owner',log:()=>{},command:async c=>c[0]==='EVAL'?1:(++count===2&&lockBusy?null:'OK'),run:async()=>{throw Error('secret-token and private mailbox');}})(request(),res);assert.equal(res.code,lockBusy?202:503);assert.doesNotMatch(JSON.stringify(res.body),/secret-token|mailbox/);}});
test('worker authenticates cron and signs only fixed preview receiver',async()=>{const config={CRON_SECRET:'c'.repeat(40),JAMES_MAIL_WORKER_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})};let calls=0;const handler=worker.createHandler({env:config,now:()=>now,fetchImpl:async(url,options)=>{calls++;assert.equal(url,'https://'+receiver.HOST+receiver.PATH);assert.equal(options.redirect,'error');assert.equal(options.body,'{}');assert.ok(crypto.verify(null,Buffer.from(receiver.canonical(options.headers['x-james-worker-time'],options.headers['x-james-worker-nonce'])),publicKey,Buffer.from(options.headers.authorization.slice(12),'base64url')));return {ok:true,status:200,json:async()=>({ok:true})};}});let res=response();await handler({method:'GET',headers:{}},res);assert.equal(res.code,401);assert.equal(calls,0);res=response();await handler({method:'GET',headers:{authorization:'Bearer '+config.CRON_SECRET}},res);assert.equal(res.code,200);assert.equal(calls,1);assert.deepEqual(res.body,{ok:true,partial:false});});

test('worker recognizes an overlap only when the receiver confirms it',async()=>{
 const config={CRON_SECRET:'c'.repeat(40),JAMES_MAIL_WORKER_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})};
 for(const [body,expected] of [[{skipped:'already_running'},200],[{},503]]){
  const handler=worker.createHandler({env:config,now:()=>now,fetchImpl:async()=>({status:202,json:async()=>body})});
  const res=response();
  await handler({method:'GET',headers:{authorization:'Bearer '+config.CRON_SECRET}},res);
  assert.equal(res.code,expected);
 }
});

const qaHost='james-isolated-qa-1bd8f93-git-private-itinerary-fixture-james-cb7a.vercel.app';
const qaEnv={...env,JAMES_MAIL_BACKGROUND_SCOPE:'travel-qa',
 VERCEL_PROJECT_ID:'prj_xV5D6jff7kSCiL5UYDpO88J7NefH',VERCEL_GIT_COMMIT_REF:'qa/private-itinerary-capture',
 VERCEL_BRANCH_URL:qaHost,JAMES_TRAVEL_QA_BRANCH_URL:qaHost,
 JAMES_TRAVEL_QA_REPLAY_ENABLED:'true',JAMES_TRAVEL_QA_APPROVED_GMAIL_ID:'synthetic-message',
 JAMES_TRAVEL_QA_APPROVED_SENDER:'qa@example.invalid',KV_REST_API_URL:'https://qa.example.invalid',
 JAMES_TRAVEL_QA_KV_URL:'https://qa.example.invalid',JAMES_TRAVEL_EVERYDAY_KV_URL:'https://everyday.example.invalid'};

test('QA worker and receiver agree on the isolated destination and host-bound signature',async()=>{
 let runs=0;
 const receive=receiver.createHandler({env:qaEnv,now:()=>now,identity:()=> 'synthetic-owner',log:()=>{},
  command:async c=>c[0]==='EVAL'?1:'OK',run:async req=>{assert.equal(req.headers.host,qaHost);runs++;return {partial:false};}});
 const config={CRON_SECRET:'c'.repeat(40),JAMES_MAIL_WORKER_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),JAMES_MAIL_WORKER_SCOPE:'travel-qa',JAMES_TRAVEL_QA_BRANCH_URL:qaHost};
 const send=worker.createHandler({env:config,now:()=>now,fetchImpl:async(url,options)=>{
  assert.equal(url,'https://'+qaHost+receiver.PATH);
  const result=response();await receive({method:options.method,headers:{...options.headers,host:new URL(url).host},body:options.body,query:{}},result);
  return {ok:result.code===200,status:result.code,json:async()=>result.body};
 }});
 const res=response();await send({method:'GET',headers:{authorization:'Bearer '+config.CRON_SECRET}},res);
 assert.equal(res.code,200);assert.equal(runs,1);
});

test('QA receiver refuses mismatched project, branch, host, storage and missing replay pin before writes',async()=>{
 for(const override of [
  {VERCEL_GIT_COMMIT_REF:'release/builder9-completion'},{VERCEL_ENV:'production'},{VERCEL_PROJECT_ID:'everyday-project'},
  {VERCEL_GIT_COMMIT_REF:'fix/calendar-refresh-diagnosis-20261031'},
  {VERCEL_BRANCH_URL:receiver.HOST},{JAMES_TRAVEL_QA_BRANCH_URL:receiver.HOST},
  {KV_REST_API_URL:qaEnv.JAMES_TRAVEL_EVERYDAY_KV_URL},
  {JAMES_TRAVEL_QA_KV_URL:qaEnv.JAMES_TRAVEL_EVERYDAY_KV_URL},
  {JAMES_TRAVEL_QA_APPROVED_GMAIL_ID:''},{JAMES_TRAVEL_QA_REPLAY_ENABLED:''},
  {JAMES_MAIL_BACKGROUND_SCOPE:'typo'}
 ]){
  const req=request();req.headers.host=qaHost;const res=response();
  await receiver.createHandler({env:{...qaEnv,...override},command:async()=>assert.fail('storage accessed'),run:async()=>assert.fail('scan ran')})(req,res);
  assert.equal(res.code,404);
 }
});

test('an everyday worker signature cannot authorize the QA receiver',async()=>{
 const req=request();req.headers.host=qaHost;const res=response();
 await receiver.createHandler({env:qaEnv,now:()=>now,command:async()=>assert.fail('storage accessed')})(req,res);
 assert.equal(res.code,401);
});

test('internal scan retains the validated QA host instead of substituting the old preview',async()=>{
 const previous={email:process.env.JAMES_AUTH_EMAIL,secret:process.env.JAMES_SESSION_SECRET};
 process.env.JAMES_AUTH_EMAIL='qa@example.invalid';process.env.JAMES_SESSION_SECRET='synthetic-session-secret-for-local-check';
 try{
  const result=await receiver.invokeScan({headers:{host:qaHost}},async(req,res)=>{
   assert.equal(req.headers.host,qaHost);assert.equal(req.headers.origin,'https://'+qaHost);
   res.status(200).json({saved:true,partial:false,revision:1});
  });assert.deepEqual(result,{partial:false,revision:1});
 }finally{
  for(const [key,value] of [['JAMES_AUTH_EMAIL',previous.email],['JAMES_SESSION_SECRET',previous.secret]])if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});

test('unknown worker scope fails before contacting any target',async()=>{
 const res=response(),config={CRON_SECRET:'c'.repeat(40),JAMES_MAIL_WORKER_SCOPE:'typo'};
 await worker.createHandler({env:config,fetchImpl:async()=>assert.fail('network accessed')})({method:'GET',headers:{authorization:'Bearer '+config.CRON_SECRET}},res);
 assert.equal(res.code,503);
});
