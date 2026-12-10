'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {chromium}=require('playwright');
const gateway=require('../api/gateway.js');
const {hashPassword}=require('../lib/auth.js');

// Run the actual login, app bootstrap, voice route and protected customer endpoint.
// Only external services (KV, media transport and provider) are isolated test doubles.
for(const sample of [
 {name:'completed cutoff decision with reasoning before text',final:'',hosted:true,resume:true,reasoning:true},
 {name:'incomplete cutoff decision never speaks a partial phrase',final:'',hosted:true,incomplete:true},
 {name:'hosted order with output_audio content',hosted:true,part:'output_audio',final:'',resume:true},
 {name:'hosted cutoff before transcript and completion',hosted:true,final:'',resume:true},
 {name:'hosted cutoff followed by a soft wait',hosted:true,final:'Wait.',decision:'HOLD'},
 {name:'indistinct caption stays silent',final:'[indistinct]',invalid:'HOLD_SOUND_UNCLEAR'},
 {name:'incidental background caption before delayed completion',final:'[background rustling]',resume:true,doneLate:true},
 {name:'confirmed noise after clear',final:'[non-speech]',resume:true},
 {name:'confirmed noise before clear',partial:'[non-',final:'[non-speech]',resume:true,lateClear:true},
 {name:'ambiguous audio confirmed as noise',final:'',decision:'NOISE',resume:true},
 ...['HOLD_SPEECH','HOLD_SOUND_UNCLEAR','HOLD_BOUNDARY_UNCLEAR','HOLD_FINISHED'].map(reason=>({name:'silent recovery outcome '+reason,final:'',invalid:reason})),
 {name:'uncertain audio with no words',final:'',decision:'HOLD'},
 {name:'provider order: clear before completion, midpoint cutoff',final:'',resume:true,doneLate:true},
 {name:'repeated anchor stays silent',final:'',invalid:'filter'},
 {name:'unmatched anchor stays silent',final:'',invalid:'invented words'},
 {name:'soft interruption with missing final words',partial:'wait',final:'',decision:'HOLD'},
 {name:'soft interruption conflicts with noise caption',partial:'one moment',final:'[non-speech]',decision:'HOLD'},
 {name:'mixed speech and noise',final:'[non-speech] give me a moment',decision:'HOLD'}
])test('QA customer briefing: '+sample.name, {timeout:60000},async()=>{
 const host='james-isolated-qa-1bd8f93-ci-james-cb7a.vercel.app', origin='https://'+host;
 const password=randomBytes(24).toString('hex'), revision=process.env.GITHUB_SHA||'1'.repeat(40);
 Object.assign(process.env,{VERCEL_ENV:'preview',VERCEL_URL:host,VERCEL_GIT_COMMIT_REF:'qa/core-conversation-review-20261208',VERCEL_GIT_COMMIT_SHA:revision,
  JAMES_AUTH_EMAIL:'rehearsal@example.test',JAMES_AUTH_PASSWORD_HASH:hashPassword(password),JAMES_SESSION_SECRET:randomBytes(32).toString('hex'),
  KV_REST_API_URL:'https://store.invalid',KV_REST_API_TOKEN:'fixture',OPENAI_API_KEY:'test-transport'});
 const values=new Map(),originalFetch=global.fetch;
 const browser=await chromium.launch();
 try{
  global.fetch=async(url,options)=>{
   if(url==='https://api.openai.com/v1/realtime/calls'){
    const cfg=JSON.parse(options.body.get('session'));assert.match(cfg.audio.input.transcription.prompt,/non-speech/);assert.ok(cfg.tools.some(tool=>tool.name==='read_customer_visit'));
    return new Response('v=0 fixture');
   }
   assert.equal(url,'https://store.invalid');
   const [op,script,,key,mode,old,next]=JSON.parse(options.body);
   let result;
   if(op==='GET')result=values.get(script)??null;
   else if(mode==='present'||mode==='absent'){
    result=(mode==='present'?values.get(key)===old:!values.has(key))?1:0;
    if(result)values.set(key,next);
   }else result=[0,0]; // disposable login limiter
   return Response.json({result});
  };
  const page=await browser.newPage();
  const paths=[],lookup=[];
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),p=url.pathname.slice(1);
   if(url.origin!==origin)return route.abort();
   if(p.startsWith('api/')&&!['api/auth/login','api/auth/session','api/james/conversation','api/james/voice','api/customer-activity'].includes(p)&&!p.endsWith('/review.js'))
    return route.fulfill({status:503,contentType:'application/json',body:'{}'});
   const headers=await request.allHeaders();
   const cookies=await page.context().cookies(origin);
   const req={method:request.method(),headers:{...headers,host,cookie:cookies.map(c=>c.name+'='+c.value).join('; ')},query:{...Object.fromEntries(url.searchParams),path:p},body:request.postData()||undefined};
   const res={code:200,headers:{},status(n){this.code=n;return this},setHeader(k,v){this.headers[k]=String(v)},end(){},send(data){this.body=data},json(data){this.setHeader('Content-Type','application/json');this.body=JSON.stringify(data)}};
   await gateway(req,res);
   if(p==='api/customer-activity' && request.method()==='POST')lookup.push(JSON.parse(res.body));
   paths.push([p,res.code]);
   await route.fulfill({status:res.code,headers:res.headers,body:res.body||''});
  });
  await page.addInitScript(()=>{
   const track={enabled:true,stop(){}};
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})});
   window.framesSent=[];
   window.RTCPeerConnection=class {
    createDataChannel(){return window.channel={readyState:'open',send:data=>framesSent.push(JSON.parse(data)),close(){}}}
    addTrack(){} async createOffer(){return {type:'offer',sdp:'v=0 synthetic'}} async setLocalDescription(){} async setRemoteDescription(){window.ready=true} close(){}
   };
   window.emit=e=>channel.onmessage({data:JSON.stringify(e)});
   window.replies=()=>framesSent.filter(e=>e.response?.metadata?.james_turn_id);
   const create=document.createElement.bind(document);
   document.createElement=(tag,...args)=>{const n=create(tag,...args);if(tag==='audio')window.testAudio=n;return n};
  });
  await page.goto(origin+'/login?rehearsal=customer-visit');
  await page.locator('#email').fill(process.env.JAMES_AUTH_EMAIL);
  await page.locator('#password').fill(password);await page.locator('#submitButton').click();
  await page.waitForFunction(()=>window.jamesVoice && !document.querySelector('main[aria-label="Sign in to James"]'));
  await page.waitForFunction(()=>document.querySelector('#qaVisitStatus')?.textContent.includes('20 Example Way'));
  assert.equal(lookup.length,1);
  await page.locator('#jamesOrb').click();
  await page.waitForFunction(()=>window.ready);
  await page.evaluate(()=>emit({type:'session.created'}));
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('#briefing').classList.contains('active'),jamesVoice.diagnostics().revision,jamesVoice.diagnostics().rehearsal]),[true,revision,true]);
  const emit=e=>page.evaluate(e=>window.emit(e),e);
  async function input(id,words,decision){
   await emit({type:'input_audio_buffer.speech_started',item_id:id});
   if(id==='sound'){
    await emit({type:'conversation.item.input_audio_transcription.delta',item_id:id,delta:'background chatter'});
    assert.equal(await page.evaluate(()=>testAudio.volume),0);
   }
   for(const type of ['speech_stopped','committed'])await emit({type:'input_audio_buffer.'+type,item_id:id});
   await emit({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:words});
   if(id==='question'||id==='recall'){assert.equal(await page.evaluate(id=>framesSent.some(e=>e.response?.metadata?.floor_item===id),id),false);return;}
   await page.waitForFunction(id=>framesSent.some(e=>e.response?.metadata?.floor_item===id),id);
   await emit({type:'response.done',response:{metadata:{floor_item:id},status:'completed',output:[{content:[{text:decision}]}]}});
  }
  async function begin(id,count){
   await page.waitForFunction(n=>replies().length===n,count);
   const metadata=await page.evaluate(()=>replies().at(-1).response.metadata);
   await emit({type:'response.created',response:{id,metadata}});
  }
  await input('question','What should I know about my next appointment?','ANSWER');await begin('lookup',1);
  await emit({type:'response.done',response:{id:'lookup',status:'completed',output:[{type:'function_call',name:'read_customer_visit',call_id:'visit',arguments:'{"which":"upcoming"}'}]}});
  await begin('briefing',2);
  const data=await page.evaluate(()=>JSON.parse(framesSent.find(e=>e.item?.call_id==='visit').item.output));
  assert.equal(lookup.length,2);assert.deepEqual(lookup[1],data);assert.equal(data.visit.site,'20 Example Way');assert.equal(data.visit.customer,'North Creek');
  assert.equal(data.history[0].occurredAt.slice(0,10),'2026-12-01');assert.match(data.history[0].notes,/generator filter lead times/i);
  await emit({type:'output_audio_buffer.started',response_id:'briefing'});
  await input('sound','Uh.','NOISE');
  assert.deepEqual(await page.evaluate(()=>[testAudio.muted,testAudio.volume,replies().length,framesSent.some(e=>e.response_id==='briefing'&&e.type==='response.cancel')]),[false,1,2,false]);
  const full='North Creek asked about filter lead times. Confirm filter availability before Friday.';
  const suffix='Confirm filter availability before Friday.';
  if(sample.hosted){
   await emit({type:'response.output_item.added',response_id:'briefing',item:{id:'briefing-message',type:'message',role:'assistant'}});
   await emit({type:'response.content_part.added',response_id:'briefing',item_id:'briefing-message',content_index:0,part:{type:sample.part||'audio'}});
  }else{
  await emit({type:'response.content_part.added',response_id:'briefing',item_id:'briefing-message',content_index:0,part:{type:'output_audio'}});
  await emit({type:'response.output_audio_transcript.done',response_id:'briefing',item_id:'briefing-message',transcript:full});
  }
  const done={type:'response.done',response:{id:'briefing',status:'completed',output:[{id:'briefing-message',type:'message',content:[{type:'output_audio',transcript:full}]}]}};
  if(!sample.doneLate&&!sample.hosted)await emit(done);
  await emit({type:'input_audio_buffer.speech_started',item_id:'throat'});
  const clear={type:'output_audio_buffer.cleared',response_id:'briefing'};
  if(!sample.lateClear)await emit(clear);
  const truncated={type:'conversation.item.truncated',item_id:'briefing-message',content_index:0,audio_end_ms:3200};
  await emit({...truncated,item_id:'wrong-message'});
  if(sample.hosted){
   await emit(truncated);
   await emit({type:'response.output_audio_transcript.done',response_id:'briefing',item_id:'briefing-message',content_index:0,transcript:full});
   await emit(done);
   await emit({type:'input_audio_buffer.speech_stopped',item_id:'throat'});
  }
  if(sample.partial)await emit({type:'conversation.item.input_audio_transcription.delta',item_id:'throat',delta:sample.partial});
  await emit({type:'input_audio_buffer.committed',item_id:'throat'});
  await emit({type:'conversation.item.input_audio_transcription.completed',item_id:'throat',transcript:sample.final});
  if(!sample.hosted){
   assert.equal(await page.evaluate(()=>framesSent.some(e=>e.response?.metadata?.cutoff_item)),false);
   await emit(truncated);
  }
  if(sample.doneLate)await emit(done);
  if(sample.lateClear)await emit(clear);
  const lexical=sample.final==='Wait.'||sample.partial==='wait'||sample.partial==='one moment'||sample.final.includes('give me');
  const field=lexical?'floor_item':'cutoff_item';
  const check=await page.evaluate(field=>framesSent.find(e=>e.response?.metadata?.[field]==='throat')?.response,field);
  assert.ok(check);assert.equal(check.conversation,'none');assert.deepEqual(check.tools,[]);
  if(!lexical){
   assert.deepEqual(check.input.slice(0,2),[{type:'item_reference',id:'briefing-message'},{type:'item_reference',id:'throat'}]);
   assert.equal(check.input[2].content[0].text,full);
   assert.equal(check.input.length,sample.final ? 4 : 3);
   if(sample.final)assert.deepEqual(JSON.parse(check.input[3].content[0].text),{transcriptionCaption:sample.final});
  }
  assert.equal(await page.evaluate(()=>replies().length),2);
  const verdict={type:'response.done',response:{metadata:{[field]:'throat'},status:'completed',output:[{type:'message',content:[{type:'output_text',text:sample.invalid||(sample.resume?'Confirm filter availability':'HOLD')}]}]}};
  if(sample.reasoning){
   assert.equal(check.max_output_tokens,1024);
   verdict.response.output.unshift({type:'reasoning'});
  }
  if(sample.incomplete){
   verdict.response.status='incomplete';
   verdict.response.status_details={reason:'max_output_tokens'};
   verdict.response.output[0].content[0].text='Confirm filter availability';
  }
  await emit(verdict);
  if(!sample.resume){
   await emit(clear);
   await emit({...verdict,response:{...verdict.response,output:[{content:[{text:'NOISE'}]}]}});
   assert.equal(await page.evaluate(()=>replies().length),2);
   assert.ok(await page.evaluate(()=>jamesVoice.diagnostics().microphone.some(t=>t.enabled)));
   await input('recall','What was their filter question?','ANSWER');await begin('recall-answer',3);
   return;
  }
  await begin('recovered',3);
  const request=await page.evaluate(()=>replies().at(-1).response);
  assert.deepEqual(request.tools,[]);assert.equal(request.tool_choice,'none');assert.equal(request.input[0].content[0].text,suffix);
  await emit({type:'output_audio_buffer.started',response_id:'recovered'});
  await emit(verdict);await emit({type:'output_audio_buffer.cleared',response_id:'briefing'});
  assert.equal(await page.evaluate(()=>replies().length),3);assert.equal(lookup.length,2);
  await emit({type:'input_audio_buffer.speech_started',item_id:'date'});
  await emit({type:'conversation.item.input_audio_transcription.delta',item_id:'date',delta:'The appointment moved'});
  await emit({type:'output_audio_buffer.started',response_id:'recovered'});
  assert.ok(await page.evaluate(()=>testAudio.muted||testAudio.volume===0),'Old briefing must stay inaudible during a spoken interruption');
  await emit({type:'input_audio_buffer.committed',item_id:'date'});
  await emit({type:'conversation.item.input_audio_transcription.completed',item_id:'date',transcript:'The appointment moved to Friday. Give me a moment.'});
  await page.waitForFunction(()=>framesSent.some(e=>e.response?.metadata?.floor_item==='date'));
  await emit({type:'response.done',response:{metadata:{floor_item:'date'},status:'completed',output:[{content:[{text:'HOLD'}]}]}});
  assert.ok(await page.evaluate(()=>framesSent.some(e=>e.type==='response.cancel'&&e.response_id==='recovered')));
  await emit({type:'output_audio_buffer.started',response_id:'recovered'});
  assert.ok(await page.evaluate(()=>testAudio.muted||testAudio.volume===0));
  await emit(verdict);assert.equal(await page.evaluate(()=>replies().length),3);
  await input('recall','Which day now and what did they need?','ANSWER');await begin('recall-answer',4);
  await emit({type:'output_audio_buffer.started',response_id:'recall-answer'});
  assert.ok(await page.evaluate(()=>!testAudio.muted&&testAudio.volume===1));
  assert.equal(paths.filter(([p,code])=>p==='api/james/voice'&&code===200).length,1);
 }finally{global.fetch=originalFetch;await browser.close()}
});
