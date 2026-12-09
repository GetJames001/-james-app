'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {createHandler}=require('../lib/routes/customer-activity');
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'qa/core-conversation-review-20261208',VERCEL_URL:'james-isolated-qa-1bd8f93-test-james-cb7a.vercel.app'};

test('voice rehearsal waits for a spoken briefing request, keeps the site across a debrief, and cannot execute live actions',{timeout:30000},async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage();
  const allowed=new Set(['voice-session.js','realtime-coordinator.mjs','conversation-bridge.mjs','turn-timing.mjs']);
  const calls=[];
  const handler=createHandler({env,identity:()=>'fiction',authorize:()=>true,store:{load:assert.fail,commit:assert.fail}});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   assert.equal(url.origin,'http://localhost');
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<button id="orb">James</button><button id="talk">Talk</button><script src="/voice-session.js"></script>'});
   const file=url.pathname.slice(1);
   if(allowed.has(file))return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(__dirname,'..',file),'utf8')});
   calls.push(file);
   const body=route.request().postDataJSON();
   if(file==='api/james/voice'){
    assert.equal(body.practiceVisit,true);return route.fulfill({body:'v=0 fixture'});
   }
   assert.equal(file,'api/customer-activity');
   assert.deepEqual(body,{type:'visit_briefing',practice:true});
   const res={status(n){this.code=n;return this;},json(data){this.data=data;}};
   await handler({method:'POST',headers:{'content-type':'application/json'},body},res);
   return route.fulfill({status:res.code,json:res.data});
  });
  await page.goto('http://localhost');
  await page.evaluate(()=>{
   const scope={accountId:'owner',conversationId:'visit',generation:1};
   const owner={current:()=>scope,snapshotIdentity:async()=>scope};
   window.sentFrames=[];
   class Peer {
    createDataChannel(){return window.channel={readyState:'open',send:msg=>window.sentFrames.push(JSON.parse(msg)),close(){}};}
    addTrack(){} async createOffer(){return {sdp:'v=0 test'};} async setLocalDescription(){} async setRemoteDescription(){window.connected=true;} close(){}
   }
   const track={enabled:true,stop(){}};
   window.controller=JamesVoiceSession.mount({practiceVisit:true,orb:document.querySelector('#orb'),button:document.querySelector('#talk'),setState(){},Peer,
    media:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})},
    ui:{prepareVoice:async()=>({scope,identityOwner:owner,history:[{role:'User',text:'private-sentinel'}]}),verifyVoice:async()=>true,detachVoice(){},interruptVoiceReply(){},context(){throw Error('practice must never read personal app context');}}
   });
   window.emit=data=>window.channel.onmessage({data:JSON.stringify(data)});
  });
  await page.click('#talk');await page.waitForFunction(()=>window.connected);
  await page.evaluate(()=>window.emit({type:'session.created'}));
  assert.equal(await page.evaluate(()=>sentFrames.filter(e=>e.type==='response.create'&&!e.response?.metadata?.floor_item).length),0);
  await page.evaluate(()=>{
   const item_id='spoken-request';
   for(const type of ['speech_started','speech_stopped','committed'])emit({type:'input_audio_buffer.'+type,item_id});
   emit({type:'conversation.item.input_audio_transcription.completed',item_id,transcript:'What should I know about my next visit?'});
  });
  await page.waitForFunction(()=>sentFrames.some(f=>f.response?.metadata?.floor_item==='spoken-request'));
  await page.evaluate(()=>emit({type:'response.done',response:{metadata:{floor_item:'spoken-request'},status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ANSWER'}]}]}}));
  let count=0;
  async function call(name,args){
   const index=++count;
   await page.waitForFunction(n=>window.sentFrames.filter(e=>e.type==='response.create'&&!e.response?.metadata?.floor_item).length>=n,index);
   await page.evaluate(({name,args,index})=>{
    const metadata=window.sentFrames.filter(e=>e.type==='response.create'&&!e.response?.metadata?.floor_item).at(-1).response.metadata;
    const id='response-'+index;
    window.emit({type:'response.created',response:{id,metadata}});
    window.emit({type:'response.done',response:{id,status:'completed',output:[{type:'function_call',name,arguments:JSON.stringify(args),call_id:'tool-'+index}]}});
   },{name,args,index});
   const result=await page.waitForFunction(i=>window.sentFrames.find(e=>e.item?.call_id==='tool-'+i)?.item.output,index);
   return JSON.parse(await result.jsonValue());
  }
  const briefing=await call('read_customer_visit',{which:'upcoming'});
  assert.equal(briefing.visit.customerId,'practice-west');
  assert.equal(briefing.history.length,1);
  const draft={appointmentId:briefing.visit.appointmentId,customerId:briefing.visit.customerId,outcome:'Filters requested',nextAction:'Prepare quote',due:'2026-12-11'};
  assert.equal((await call('draft_visit_followup',{...draft,customerId:'practice-east'})).status,'briefing_required');
  assert.equal((await call('draft_visit_followup',draft)).status,'draft_for_review');
  const saved=await call('read_customer_visit',{which:'last_briefed'});
  assert.equal(saved.draft.due,draft.due);assert.equal(saved.draft.visit.customerId,draft.customerId);
  assert.equal((await call('create_reminder',{})).status,'unavailable_in_practice');
  assert.deepEqual(calls,['api/james/voice','api/customer-activity']);
  assert.equal(await page.evaluate(()=>JSON.stringify(window.sentFrames).includes('private-sentinel')),false);
 }finally{await browser.close();}
});
