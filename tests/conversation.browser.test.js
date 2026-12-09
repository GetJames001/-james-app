'use strict';
// Isolated browser fixture: no live providers, accounts, credentials, or hosted writes.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const auth=require('../lib/auth.js');
const {createHeadStore}=require('../lib/conversation/head-store.cjs');
const {createHandler}=require('../lib/routes/conversation.js');
const origin='https://www.getjames.ai';
process.env.JAMES_AUTH_EMAIL='browser-fixture@example.test';
process.env.JAMES_SESSION_SECRET='synthetic-browser-fixture-secret-at-least-32-characters';

test('shared James conversation does not carry customer records between business contexts',async()=>{
 const browser=await chromium.launch();try{
  const h=await fixture(browser),context=await browser.newContext();await h.install(context);h.recover();
  await context.addCookies([{name:auth.SESSION_COOKIE,value:auth.createSessionToken(process.env.JAMES_AUTH_EMAIL),url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();await page.goto(origin);
  await page.evaluate(()=>{window.jamesDatabaseQuestion=async()=>({ok:true,databaseWorkspace:'business-a',answer:'Private Alpha Company · Ada Private · source-a'});});
  await page.getByLabel('Question',{exact:true}).fill('Find my prospects');await page.getByRole('button',{name:'Ask James',exact:true}).click();await page.getByText('Private Alpha Company · Ada Private · source-a',{exact:true}).waitFor();
  await page.evaluate(()=>{window.testUI.cancelReply();window.jamesDatabaseQuestion=async()=>({databaseWorkspace:'business-b',question:'Current business B reference: Fictional Beta Company'});});
  await page.getByLabel('Question',{exact:true}).fill('Summarize current company');await page.getByRole('button',{name:'Ask James',exact:true}).click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();
  assert.match(h.questions.at(-1),/Fictional Beta Company/);assert.doesNotMatch(h.questions.at(-1),/Private Alpha|Ada Private|source-a/);
  await page.reload();await page.getByLabel('Question',{exact:true}).fill('Continue');await page.getByRole('button',{name:'Ask James',exact:true}).click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();assert.doesNotMatch(h.questions.at(-1),/Private Alpha|Ada Private|source-a|Fictional Beta/);
  await context.close();
 }finally{await browser.close();}
});

async function fixture(browser){
 const values=new Map();let failure=true,providerCalls=0;const questions=[];
 const store=createHeadStore({read:async k=>values.get(k)??null,compareAndSwap:async(k,old,next)=>{if((values.get(k)??null)!==old)return false;values.set(k,next);return true;}});
 const handler=createHandler({store});
 async function install(context){
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==origin)throw Error('Unexpected external request');
   const headers={...await request.allHeaders(),host:url.host};
   if(url.pathname==='/api/james/conversation'){
    const response={code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
    await handler({method:request.method(),headers,query:{},body:request.postData()||undefined},response);
    return route.fulfill({status:response.code,headers:response.headers,contentType:'application/json',body:JSON.stringify(response.body)});
   }
   if(url.pathname==='/api/fast'){
    const response={code:200,setHeader(){},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
    if(!auth.requireAuth({headers},response,{csrf:true}))return route.fulfill({status:response.code,json:response.body});
    providerCalls++;questions.push(JSON.parse(request.postData()).question);
    return route.fulfill({status:failure?502:200,json:failure?{ok:false,error:'FAST_MODEL_UNAVAILABLE'}:{ok:true,answer:'Recovered fixture reply'}});
   }
   if(['/conversation-ui.js','/conversation-runtime.js'].includes(url.pathname))return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(__dirname,'..',url.pathname.slice(1)),'utf8')});
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:`<!doctype html><label>Question<textarea id="question"></textarea></label><div><button id="ask">Ask James</button></div><button id="project">Ask about project</button><div id="answer"></div><script src="/conversation-runtime.js"></script><script src="/conversation-ui.js"></script><script>window.testUI=JamesConversationUI.mount({syncHistory:true,input:document.querySelector('#question'),answer:document.querySelector('#answer'),askButton:document.querySelector('#ask')});document.querySelector('#ask').onclick=()=>testUI.ask();document.querySelector('#project').onclick=()=>testUI.askWorkbench('What next?',{title:'Synthetic bench',objective:'Use cobalt acorn',versions:[]});window.addEventListener('pagehide',()=>testUI.suspend());</script>`});
   return route.fulfill({status:404,body:''});
  });
 }
 return {install,recover(){failure=false;},calls:()=>providerCalls,questions};
}

test('browser provider failure retains draft, retry works, and fresh read confirms End',async()=>{
 const browser=await chromium.launch();try{
  const h=await fixture(browser),context=await browser.newContext();await h.install(context);
  await context.addCookies([{name:auth.SESSION_COOKIE,value:auth.createSessionToken(process.env.JAMES_AUTH_EMAIL),url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();await page.goto(origin);
  await page.locator('#question').fill('Synthetic retained draft');await page.locator('#ask').click();
  await page.getByRole('status').filter({hasText:'configured model is unavailable'}).waitFor();
  assert.equal(await page.locator('#question').inputValue(),'Synthetic retained draft');
  h.recover();await page.locator('#ask').click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();
  assert.equal(await page.locator('#question').inputValue(),'');
  await page.getByRole('button',{name:'End conversation',exact:true}).click();await page.getByRole('status').filter({hasText:'Conversation ended'}).waitFor();
  const read=await context.newPage();await read.goto(origin+'/api/james/conversation');
  const ended=JSON.parse(await read.locator('body').innerText());assert.equal(ended.status,'ended');assert.ok(ended.conversationId);
  const outsider=await browser.newContext();await h.install(outsider);const denied=await outsider.newPage();
  const result=await denied.goto(origin+'/api/james/conversation');assert.equal(result.status(),401);
  assert.equal(JSON.parse(await denied.locator('body').innerText()).error,'UNAUTHORIZED');
  assert.equal(h.calls(),2);await outsider.close();await context.close();
 }finally{await browser.close();}
});
test('browser reload retains verified Workbench context and End removes it',async()=>{
 const browser=await chromium.launch();try{
  const h=await fixture(browser),context=await browser.newContext();await h.install(context);h.recover();
  await context.addCookies([{name:auth.SESSION_COOKIE,value:auth.createSessionToken(process.env.JAMES_AUTH_EMAIL),url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();await page.goto(origin);await page.getByRole('button',{name:'Ask about project',exact:true}).click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();
  await page.reload();await page.getByLabel('Question',{exact:true}).fill('What were we working on?');await page.getByRole('button',{name:'Ask James',exact:true}).click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();assert.match(h.questions[1],/Workbench project: Synthetic bench/);assert.match(h.questions[1],/cobalt acorn/);
  await page.getByRole('button',{name:'End conversation',exact:true}).click();await page.getByRole('status').filter({hasText:'Conversation ended'}).waitFor();await page.reload();await page.getByLabel('Question',{exact:true}).fill('New conversation');await page.getByRole('button',{name:'Ask James',exact:true}).click();await page.getByText('Recovered fixture reply',{exact:true}).waitFor();assert.doesNotMatch(h.questions[2],/Synthetic bench|cobalt acorn/);await context.close();
 }finally{await browser.close();}
});

test('voice playback history and periodic connection check can overlap without detaching voice',async()=>{
 const browser=await chromium.launch();try{
  const h=await fixture(browser),context=await browser.newContext();await h.install(context);
  await context.addCookies([{name:auth.SESSION_COOKIE,value:auth.createSessionToken(process.env.JAMES_AUTH_EMAIL),url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();await page.goto(origin);
  await page.evaluate(async()=>{
   window.voiceEnded=0;
   window.voicePrepared=await testUI.prepareVoice({subscribeTurn:()=>()=>{},end:()=>window.voiceEnded++,interruptReply(){}});
  });
  let release,entered;const gate=new Promise(resolve=>release=resolve),firstRead=new Promise(resolve=>entered=resolve);
  await page.route('**/api/james/conversation',async route=>{
   if(route.request().method()==='GET'){entered();await gate;}
   await route.fallback();
  });
  await page.evaluate(()=>{window.voiceCheck=testUI.verifyVoice(window.voicePrepared.scope);});
  await firstRead;
  await page.evaluate(()=>{window.voiceHistorySave=testUI.rememberVoice(window.voicePrepared.scope,'Synthetic briefing request','Synthetic spoken briefing');});
  release();
  const result=await page.evaluate(async()=>({results:await Promise.all([window.voiceCheck,window.voiceHistorySave]),ended:window.voiceEnded}));
  assert.deepEqual(result,{results:[true,true],ended:0});
  assert.equal(h.calls(),0,'no provider call is needed to verify this race');
  await context.close();
 }finally{await browser.close();}
});

test('two independent browser sessions resume a confirmed customer exchange',async()=>{
 const browser=await chromium.launch();
 try {
  const h=await fixture(browser);h.recover();
  async function device(){
   const context=await browser.newContext();
   await h.install(context);
   await context.addCookies([{name:auth.SESSION_COOKIE,value:auth.createSessionToken(process.env.JAMES_AUTH_EMAIL),url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
   const page=await context.newPage();await page.goto(origin);return page;
  }
  const phone=await device();
  assert.equal((await phone.evaluate(()=>testUI.ask({text:'North Creek requested a filter quote on Friday.'}))).status,'completed');
  await phone.context().close();
  const tablet=await device();
  assert.equal((await tablet.evaluate(()=>testUI.ask({text:'What did the customer request?'}))).status,'completed');
  assert.match(h.questions.at(-1),/North Creek requested a filter quote on Friday/);
 } finally {await browser.close();}
});
