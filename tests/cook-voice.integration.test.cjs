const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

for(const scenario of ['ready','overlap','navigate away','close voice'])
test('Cook with James: '+scenario,{timeout:12000},async()=>{
 const root=path.join(__dirname,'..');
 const surface=new EventTarget();
 globalThis.window=globalThis;
 globalThis.addEventListener=surface.addEventListener.bind(surface);
 globalThis.dispatchEvent=surface.dispatchEvent.bind(surface);
 const storage=()=>{const m=new Map();return {getItem:key=>m.get(key)??null,setItem:(key,value)=>m.set(key,String(value))};};
 globalThis.localStorage=storage();globalThis.sessionStorage=storage();
 localStorage.setItem('james:voice-input-mode:v1','quiet');
 class Element extends EventTarget{
  constructor(tag='div'){super();this.tag=tag;this.dataset={};this.style={setProperty(){}};this.ownerDocument=globalThis.document;this.children=[];this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
  append(...nodes){this.children.push(...nodes);} replaceChildren(...nodes){this.children=nodes;}
  get options(){return this.children;}
  get value(){return this._value??this.options[0]?.value;}
  set value(value){this._value=value;}
  setAttribute(){} querySelector(){return new Element();} querySelectorAll(){return [];}
  closest(){return this;} showModal(){this.open=true;} close(){this.open=false;} pause(){}
  get parentElement(){return this;}
 }
 const nodes=new Map();
 globalThis.document=new EventTarget();
 Object.assign(document,{hidden:false,createElement:tag=>new Element(tag),getElementById(id){if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},querySelector:()=>null,querySelectorAll:()=>[]});
 document.body=new Element();
 require('../recipe-guide.js');require('../voice-session.js');
 const mountMagazine=new Function(fs.readFileSync(path.join(root,'magazine.js'),'utf8')+'\nreturn mountMagazine;')();
 const scope={accountId:'fixture',conversationId:'fixture-cook',generation:1};
 const frames=[];let peers=0,stops=0,screen='lifestyle',channel;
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
  mountMagazine({list:async()=>[],read:async()=>null,save:async()=>{}});
  await voice.start();
  emit({type:'session.created',session:{audio:{input:{turn_detection:null}}}});
  screen='recipes';dispatchEvent(new Event('james:page-changed'));
  const talk=document.body.children[0].children.find(e=>e.className==='james-hold-to-talk');
  const key=kind=>Object.assign(new Event(kind,{cancelable:true}),{key:' ',repeat:false});
  const overlapping=scenario!=='ready';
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
  assert.equal(document.getElementById('cookReader').open,false);
  const requestedCook=()=>frames.some(f=>f.item?.content?.[0]?.text?.includes('selected saved cookbook recipe'));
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
    assert.equal(requestedCook(),false);
    assert.equal(track.enabled,false);
    return;
   }
   if(scenario==='close voice'){
    assert.equal(requestedCook(),false);
    assert.equal(responses().length,0);
    assert.equal(track.enabled,false);
    assert.equal(stops,1);
    return;
   }
  }
  await until(requestedCook);
  assert.equal(responses().length,1,'only the explicitly requested Cook turn should answer');
  assert.ok(frames.some(f=>f.item?.content?.[0]?.text?.includes('selected saved cookbook recipe')));
  const first=await recipeTool('start','recipe-start');
  assert.equal(first.step,1);assert.match(first.instruction,/whisk oil and flour/);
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
  await holdAndCommit('repeat-turn',scenario==='ready'?3000:100);
  const repeated=await recipeTool('repeat','recipe-repeat');
  assert.equal(repeated.step,1);assert.equal(repeated.instruction,first.instruction);
  await holdAndCommit('next-turn',100);
  const next=await recipeTool('next','recipe-next');
  assert.equal(next.step,2);assert.notEqual(next.instruction,first.instruction);
  assert.deepEqual({peers,stops,enabled:track.enabled,commits:frames.filter(f=>f.type==='input_audio_buffer.commit').length},{peers:1,stops:0,enabled:false,commits:overlapping?3:2});
 }finally{voice.close();}
 assert.equal(stops,1);
});
