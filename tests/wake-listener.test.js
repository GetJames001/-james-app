'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../wake-listener');
function fixture(available='available'){
 let starts=0,aborts=0,wakes=0,current;const prompts=[],states=[],doc={hidden:false};
 class Recognition extends EventTarget{static async available(options){assert.equal(options.processLocally,true);return available;}static async install(options){assert.equal(options.processLocally,true);return true;}constructor(){super();this.processLocally=false;}start(){starts++;current=this;assert.equal(this.processLocally,true);this.onstart?.();}abort(){aborts++;queueMicrotask(()=>this.dispatchEvent(new Event('end')));}}
 const listener=create({Recognition,document:doc,permissions:{query:async()=>({state:'granted'})},onStatus:s=>states.push(s),onWake:async prompt=>{wakes++;prompts.push(prompt);}});return {listener,doc,states,prompts,starts:()=>starts,aborts:()=>aborts,wakes:()=>wakes,emit:text=>current.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]})};
}
test('no mic before opt-in; only Hey James wakes and abort/end precedes handoff',async()=>{const f=fixture();assert.equal(f.starts(),0);await f.listener.enable();assert.equal(f.starts(),1);await f.emit('James said the weather is clear');assert.equal(f.wakes(),0);await f.emit('Hey, James');assert.equal(f.wakes(),1);assert.equal(f.aborts(),1);assert.equal(f.listener.snapshot().localOnly,true);await f.listener.disable();});
test('unsupported and downloadable browsers never fall back to remote audio',async()=>{for(const state of ['unavailable','downloadable']){const f=fixture(state);await f.listener.enable();assert.equal(f.starts(),0);assert.equal(f.listener.snapshot().phase,state==='downloadable'?'download_required':'unsupported');}const listener=create({Recognition:class{},document:{hidden:false}});await listener.enable();assert.equal(listener.snapshot().phase,'unsupported');});
test('pause releases microphone and hidden documents cannot restart it',async()=>{const f=fixture();await f.listener.enable();f.doc.hidden=true;await f.listener.pause();await f.listener.resume();assert.equal(f.starts(),1);f.doc.hidden=false;await f.listener.resume();assert.equal(f.starts(),2);await f.listener.disable();assert.equal(f.aborts(),2);});
test('permission denial on noninteractive resume never requests microphone',async()=>{let starts=0;class Recognition{static async available(){return 'available';}constructor(){this.processLocally=false;}start(){starts++;}}const listener=create({Recognition,document:{hidden:false},permissions:{query:async()=>({state:'prompt'})}});await listener.restore();assert.equal(starts,0);assert.equal(listener.snapshot().phase,'permission_required');});

test('external talk link is consumed once and waits for an explicit microphone action',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const doc=new EventTarget();
 const node=()=>({children:[],dataset:{},style:{},options:[],append(...children){this.children.push(...children);this.options.push(...children);},setAttribute(){},focus(){this.focused=true;}});
 doc.createElement=node;doc.body=node();doc.hidden=false;
 const root=new EventTarget(),location={hash:'#talk-to-james',pathname:'/',search:'?view=briefing'};
 let micCalls=0,wakes=0;
 Object.assign(root,{location,history:{state:null,replaceState(_state,_title,path){assert.equal(path,'/?view=briefing');location.hash='';}},navigator:{},jamesWallDisplay:{wake(){wakes++;}}});
 vm.runInNewContext(fs.readFileSync(require.resolve('../voice-session'),'utf8'),{window:root,fetch,CustomEvent});
 const orb={...node(),ownerDocument:doc};
 const voice=root.JamesVoiceSession.mount({ui:{},orb,setState(){},media:{getUserMedia(){micCalls++;}}});
 voice.showExternalLaunch();voice.showExternalLaunch();
 const panel=doc.body.children[0],start=panel.children.find(child=>child.textContent==='Start conversation');
 assert.equal(panel.hidden,false);assert.equal(start.hidden,false);assert.equal(start.focused,true);
 assert.equal(wakes,1);assert.equal(micCalls,0);assert.equal(voice.active(),false);
});

test('wake forwards the spoken schedule question once and ignores ordinary speech',async()=>{
 const f=fixture();await f.listener.enable();await f.emit('The radio says James is next');await f.emit('Hey Jameson');await f.emit('Hey James, what’s on my schedule?');assert.deepEqual(f.prompts,['what’s on my schedule?']);await f.listener.disable();
});

test('regular Briefing and navigation keep wake available and hand off the full question',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const node=()=>Object.assign(new EventTarget(),{dataset:{},style:{setProperty(){}},append(){},setAttribute(){}});
 const doc=Object.assign(new EventTarget(),{body:node(),hidden:false,createElement:node,createTextNode:node,querySelector:()=>null});
 const root=Object.assign(new EventTarget(),{document:doc,matchMedia:()=>new EventTarget()});
 let options,restored=0,started;
 root.JamesWakeListener={create(config){options=config;return {restore(){restored++;},pause:async()=>true,resume(){}};}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../wall-display'),'utf8'),{window:root,fetch,setInterval:()=>1,clearInterval});
 root.JamesWallDisplay.mount({app:node(),storage:{getItem:()=>'{"mode":"regular","wake":true}'},voice:()=>({active:()=>false,start:opts=>{started=opts;}})});
 assert.equal(restored,1);
 assert.equal(options.allowed(),true);
 root.dispatchEvent(new Event('james:page-changed'));
 assert.equal(options.allowed(),true);
 await options.onWake('What is on my schedule?');
 assert.equal(started.fromWake,true);
 assert.equal(started.prompt,'What is on my schedule?');
 assert.equal(doc.body.dataset.wallAmbient,'false');
 doc.hidden=true;
 assert.equal(options.allowed(),false);
});

test('voice keeps Briefing uncovered while connecting and shows only actionable connection errors',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const doc=new EventTarget();
 const node=()=>({children:[],dataset:{},style:{},options:[],append(...children){this.children.push(...children);this.options.push(...children);},setAttribute(){},pause(){}});
 doc.createElement=node;doc.body=node();doc.hidden=false;doc.querySelector=selector=>selector==='#briefing.active'?{}:null;
 const root=Object.assign(new EventTarget(),{navigator:{},jamesWallDisplay:{pauseWake:async()=>true}});
 let calls=0;
 vm.runInNewContext(fs.readFileSync(require.resolve('../voice-session'),'utf8'),{window:root,fetch,CustomEvent,AbortController,clearTimeout,clearInterval});
 const orb={...node(),ownerDocument:doc};
 const voice=root.JamesVoiceSession.mount({ui:{},orb,setState(){},Peer:function(){},media:{async getUserMedia(){calls++; assert.equal(panel.hidden,true);const error=new Error('Denied');error.name='NotAllowedError';throw error;}}});
 const panel=doc.body.children[0],transcript=panel.children.find(child=>child.className==='james-voice-transcript');
 await voice.start({fromWake:true,prompt:'What is on my schedule?'});
 assert.equal(calls,1);assert.equal(voice.active(),false);
 assert.equal(panel.hidden,false);assert.equal(transcript.hidden,true);assert.equal(panel.children[1].open,true);
 assert.match(panel.children[0].textContent,/Allow microphone access/);
});
