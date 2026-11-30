const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

for(const scenario of ['cold','ready','overlap','navigate away','close voice','leave before connection'])
test('Cook with James: '+scenario,{timeout:12000},async()=>{
 const root=path.join(__dirname,'..');
 const surface=new EventTarget();
 globalThis.window=globalThis;
 globalThis.location=new URL("https://james.example.test/");
 globalThis.addEventListener=surface.addEventListener.bind(surface);
 globalThis.dispatchEvent=surface.dispatchEvent.bind(surface);
 const storage=()=>{const m=new Map();return {getItem:key=>m.get(key)??null,setItem:(key,value)=>m.set(key,String(value))};};
 globalThis.localStorage=storage();globalThis.sessionStorage=storage();
 localStorage.setItem('james:voice-input-mode:v1','quiet');
 class Element extends EventTarget{
  constructor(tag='div'){super();this.tag=tag;this.dataset={};this.style={setProperty(){}};this.ownerDocument=globalThis.document;this.children=[];this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
  append(...nodes){for(const node of nodes){if(node.parent)node.parent.children=node.parent.children.filter(child=>child!==node);node.parent=this;this.children.push(node);}} replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  get options(){return this.children;}
  get value(){return this._value??this.options[0]?.value;}
  set value(value){this._value=value;}
  setAttribute(){} querySelector(){return new Element();} querySelectorAll(){return [];}
  closest(){return this;} after(){} focus(){} showModal(){this.open=true;} close(){this.open=false;this.dispatchEvent(new Event('close'));} pause(){}
  get parentElement(){return this.parent||this;}
 }
 const nodes=new Map();
 globalThis.document=new EventTarget();
 Object.assign(document,{hidden:false,createElement:tag=>new Element(tag),getElementById(id){if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},querySelector:sel=>sel==='.page.active'?Object.assign(new Element(),{id:screen}):null,querySelectorAll:()=>[]});
 document.body=new Element();
 require('../recipe-guide.js');require('../voice-session.js');
 const mountMagazine=new Function(fs.readFileSync(path.join(root,'magazine.js'),'utf8')+'\nreturn mountMagazine;')();
 const scope={accountId:'fixture',conversationId:'fixture-cook',generation:1};
 const frames=[];let peers=0,stops=0,screen='lifestyle',channel;
 const recipe={title:'Publisher Gumbo Fixture',url:'https://mycoffeehasbutter.com/cajun-chicken-and-sausage-gumbo/',publisher:'Fixture publisher',ingredients:['6 cups chicken broth'],steps:['Brown the sausage and set it aside.','Cook the vegetables and garlic.']};
 const priorFetch=globalThis.fetch;
 globalThis.fetch=async()=>({ok:true,json:async()=>({})});
 class Peer{
  constructor(){peers++;}
  createDataChannel(){return channel={readyState:'open',ordered:true,maxRetransmits:null,maxPacketLifeTime:null,send:raw=>frames.push(JSON.parse(raw)),close(){}};}
  addTrack(){} async createOffer(){return {sdp:'fixture'};} async setLocalDescription(){} async setRemoteDescription(){} close(){}
 }
 const track={enabled:true,readyState:'live',stop(){this.enabled=false;this.readyState='ended';stops++;}};
 const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
 const ui={prepareVoice:async()=>({scope,history:[],identityOwner:{current:()=>scope,snapshotIdentity:async()=>scope}}),verifyVoice:async()=>true,detachVoice(){},context:()=>({page:screen}),navigate:async()=>({status:'ready'}),interruptVoiceReply(){},rememberVoice:async()=>{}};
 const voice=globalThis.jamesVoice=JamesVoiceSession.mount({ui,orb:document.getElementById('orb'),setState(){},Peer,media:{getUserMedia:async()=>stream},fetcher:async()=>({ok:true,text:async()=>'answer'})});
 const emit=e=>channel.onmessage({data:JSON.stringify(e)});
 const responses=()=>frames.filter(frame=>frame.type==='response.create');
 async function until(fn){
  for(let i=0;i<100;i++){const v=fn();if(v)return v;await delay(10);}
  assert.fail('Expected voice frame was not sent: '+JSON.stringify(voice.diagnostics()));
 }
 async function recipeTool(action,id){
  const request=responses().at(-1);
  emit({type:'response.created',response:{id,metadata:request.response.metadata}});
  emit({type:'response.done',response:{id,status:'completed',output:[{type:'function_call',name:'read_recipe',call_id:id,arguments:JSON.stringify({action})}]}});
  return JSON.parse((await until(()=>frames.find(e=>e.item?.call_id===id))).item.output);
 }
 try{
  mountMagazine({list:async()=>({files:[{name:'gumbo.james-recipe.json',id:'fixture'}]}),read:async()=>({text:async()=>JSON.stringify(recipe)}),save:async()=>{}});
  const cold=['cold','leave before connection'].includes(scenario);
  const ready=()=>emit({type:'session.created',session:{audio:{input:{turn_detection:null}}}});
  if(!cold){await voice.start();ready();}
  screen='recipes';dispatchEvent(new Event('james:page-changed'));
  await until(()=>document.getElementById('bookPage').children[0]?.textContent===recipe.title);
  const talk=document.body.children[0].children.find(e=>e.className==='james-hold-to-talk');
  const key=kind=>Object.assign(new Event(kind,{cancelable:true}),{key:' ',repeat:false});
  const overlapping=['overlap','navigate away','close voice'].includes(scenario);
  if(overlapping){
   talk.dispatchEvent(key('keydown'));
   emit({type:'input_audio_buffer.cleared',event_id:'clear-navigation'});
   await delay(400);
   talk.dispatchEvent(key('keyup'));
   assert.equal(track.enabled,false);
  }
  document.getElementById('cookbookCover').onclick();
  assert.equal(document.getElementById('cookReader').open,true);
  document.getElementById('cookWithJames').onclick();
  const reader=document.getElementById('cookReader');
 const controls=document.getElementById('cookVoiceControls');
 assert.equal(reader.open,true);
 assert.ok(controls.children.some(panel=>panel.children.includes(talk)),'voice controls must be inside the open recipe dialog');
 assert.equal(document.getElementById('bookPage').children[0]?.textContent,recipe.title);
  const requestedCook=()=>responses().find(f=>f.response.tool_choice==='none');
  if(cold){
   await until(()=>channel?.onmessage);
   assert.equal(responses().length,0,'wait for the voice channel and muted start');
   if(scenario==='leave before connection'){
    screen='lifestyle';dispatchEvent(new Event('james:page-changed'));
    ready();await delay(40);assert.equal(responses().length,0);
    assert.equal(reader.open,false);assert.equal(controls.children.length,0);
    return;
   }
   ready();
  }
  if(overlapping){
   assert.equal(responses().length,0);
   if(scenario==='navigate away'){
    screen='lifestyle';dispatchEvent(new Event('james:page-changed'));
   }else if(scenario==='close voice'){
    voice.close();
   }
   await delay(scenario==='overlap'?3000:100);
   assert.equal(voice.active(),scenario!=='close voice');
   emit({type:'input_audio_buffer.committed',item_id:'nav-turn'});
   emit({type:'input_audio_buffer.committed',item_id:'nav-turn'});
   if(scenario==='navigate away'){
    await until(()=>responses().length===1);
    assert.equal(requestedCook(),undefined);
    assert.equal(track.enabled,false);
    return;
   }
   if(scenario==='close voice'){
    assert.equal(requestedCook(),undefined);
    assert.equal(responses().length,0);
    assert.equal(track.enabled,false);
    assert.equal(stops,1);
    return;
   }
  }
  const opening=await until(requestedCook);
  assert.equal(responses().length,1,'only the explicitly requested Cook turn should answer');
  assert.equal(opening.response.tool_choice,'none');
  assert.equal(opening.response.conversation,undefined,'keep the spoken invitation in the ongoing conversation');
  assert.equal(opening.response.input,undefined);
  assert.ok(opening.response.instructions.includes(recipe.title));
  assert.ok(!opening.response.instructions.includes(recipe.steps[0]));
  assert.ok(!opening.response.instructions.includes(recipe.steps[1]));
  assert.equal(frames.filter(f=>f.item?.role==='user').length,0);
  assert.equal(track.enabled,false);
  assert.equal(jamesRecipes.read('current').status,'not_started');
  emit({type:'response.created',response:{id:'cook-opening',metadata:opening.response.metadata}});
  emit({type:'output_audio_buffer.started',response_id:'cook-opening'});
  await until(()=>voice.diagnostics().phase==='speaking');
  emit({type:'response.done',response:{id:'cook-opening',status:'completed',output:[]}});
  emit({type:'output_audio_buffer.stopped',response_id:'cook-opening'});
  await until(()=>voice.diagnostics().phase==='muted');
  async function holdAndCommit(id,wait){
   const key=kind=>Object.assign(new Event(kind,{cancelable:true}),{key:' ',repeat:false});
   talk.dispatchEvent(key('keydown'));
   emit({type:'input_audio_buffer.cleared',event_id:'clear-'+id});
   assert.equal(track.enabled,true);
   await delay(400);
   talk.dispatchEvent(key('keyup'));
   assert.equal(track.enabled,false);
   const before=responses().length;
   await delay(wait);
   assert.equal(voice.active(),true,'slow acknowledgement must not close voice');
   emit({type:'input_audio_buffer.committed',item_id:id});
   emit({type:'input_audio_buffer.committed',item_id:id});
   await until(()=>responses().length===before+1);
  }
  await holdAndCommit('ready-to-cook',scenario==='ready'?3000:100);
  const first=await recipeTool('start','recipe-start');
  assert.equal(first.step,1);assert.equal(first.instruction,recipe.steps[0]);
  await holdAndCommit('repeat-turn',100);
  const repeated=await recipeTool('repeat','recipe-repeat');
  assert.equal(repeated.step,1);assert.equal(repeated.instruction,first.instruction);
  await holdAndCommit('next-turn',100);
  const next=await recipeTool('next','recipe-next');
  assert.equal(next.step,2);assert.notEqual(next.instruction,first.instruction);
  assert.deepEqual({peers,stops,enabled:track.enabled,commits:frames.filter(f=>f.type==='input_audio_buffer.commit').length},{peers:1,stops:0,enabled:false,commits:overlapping?4:3});
  assert.equal(reader.open,true);
  document.getElementById('cookClose').onclick();
  assert.equal(reader.open,false);
  assert.equal(controls.children.length,0);
  assert.equal(voice.active(),true,'closing the recipe does not reconnect voice');
 }finally{voice.close();globalThis.fetch=priorFetch;}
 assert.equal(stops,1);
});
