'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.NODE_ENV='test';process.env.JAMES_CRM_OFFLINE_FIXTURE='1';
const {openJournal}=require('../lib/intelligent-crm/fixture-journal.cjs'),{update}=require('../lib/intelligent-crm/field.cjs'),{question,plan}=require('../lib/intelligent-crm/field-dialog.cjs');
const {outlookEmulator}=require('./helpers/crm-outlook-emulator.cjs');
const {personalMailbox}=require('../lib/microsoft/compose.js'),{readFiles}=require('../lib/intelligent-crm/email-files.cjs'),{render}=require('../lib/intelligent-crm/field-view.cjs');
const model=require('../lib/customer-database/model.cjs'),{customer}=require('../lib/customer-activity/records.cjs');
const owner='fictional-integration-owner',workspaceId='qa-workspace',person={name:'Tony Ellis',company:'546 Goat Herders',role:'Site Manager',email:'tony@example.invalid',site:'123 Main Street, Las Vegas, NV 89167'};
const contact='Tony Ellis, Site Manager at 546 Goat Herders. 123 Main Street, Las Vegas, NV 89167. Email: tony@example.invalid.';
const notes='Tony wants a generator service quote. I need to inspect the generator before preparing pricing. Send him an email asking when he is available for a site visit.';
const NOW=Date.parse('2026-12-17T18:00:00Z'),files=JSON.stringify([{name:'notes.txt',base64:Buffer.from('Fictional leave-behind').toString('base64')}]);
async function setup(t,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'crm-outlook-workflow-')),provider=outlookEmulator(options);
 const open=()=>openJournal({filename:path.join(dir,'db.sqlite'),owner,workspaceId,sender:{name:'Fictional Salesperson',email:personalMailbox},reviewKey:Buffer.alloc(32,19),now:()=>NOW,outlookFixture:{open:provider.open},readAppointment:id=>id==='appt-tony'?{id,person,history:'Prior fictional inquiry'}:null});
 let j=open();const r=model.registryKey(owner),d=model.identityKey(owner,workspaceId);
 const company={...customer({id:'existing-company',name:person.company,contacts:[{id:'existing-contact',name:person.name,email:person.email,phone:''}],source:'customer-database'}),website:'',industry:'',status:'',tags:[],revision:1,locations:[{id:'fixture-location',address:'123 Main Street',city:'Las Vegas',state:'NV',postal_code:'89167',country:''}],sources:[],provenance:{},notes:[],activities:[],nextActions:[],history:[]};
 await j.command(['EVAL','',1,r,'absent','',JSON.stringify({version:1,workspaces:[{id:workspaceId,name:'Fictional workspace',createdAt:new Date(NOW).toISOString()}],operations:[]})]);
 await j.command(['EVAL','',1,d,'absent','',JSON.stringify({...model.empty(),revision:1,companies:[company]})]);
 t.after(()=>{j.close();fs.rmSync(dir,{recursive:true,force:true});});
 return {get j(){return j;},restart(){j.close();j=open();},provider};
}
async function step(j,s,cmd,fields={}){await update(j,s,new URLSearchParams({cmd,rev:s.rev,...fields}));return j.load(s.id);}
async function start(j,scheduled=false){let s=await j.create(scheduled?{scheduled:true,appointmentId:'appt-tony'}:{});if(!scheduled)s=await step(j,s,'next',{text:contact});s=await step(j,s,'next',{text:notes});assert.equal(question(s),'review');s=await step(j,s,'compose:edit');return step(j,s,'compose:next',{composeTo:person.email,composeSubject:'Generator inspection',composeBody:'Hi Tony,\n\nPlease share your availability.\n\nFictional Salesperson',composeFiles:files});}
async function approval(j,s,wait=false){const candidate={...s,emailMode:wait?'wait':'now'},match=await j.prepare(candidate);return {[wait?'waitHash':'reviewHash']:j.reviewHash(candidate,match)};}
test('accepted Quick Capture → Review Visit → one approval → actual reused Outlook sender code with simulated Graph, exact inline-edited email and attachment',async t=>{
 const f=await setup(t),s=await start(f.j),fields=await approval(f.j,s);
 assert.equal(f.provider.calls.length,0);
 await assert.rejects(step(f.j,s,'authorize',{reviewHash:'forged'}),/STALE/);assert.equal(f.provider.calls.length,0);
 const approved=await step(f.j,await f.j.load(s.id),'authorize',fields);
 assert.equal(approved.finished,true);assert.equal(f.provider.counts.creates,1);assert.equal(f.provider.counts.sends,1);
 const [draft]=f.provider.drafts.values();assert.equal(draft.subject,'Generator inspection');assert.equal(draft.toRecipients[0].emailAddress.address,person.email);assert.equal(draft.files[0].contentBytes,readFiles(files)[0].base64);
 const rows=await f.j.rows(approved);assert.ok(rows.every(r=>r.state==='verified'));assert.ok(rows.some(r=>r.kind==='package'));
 const html=render({s:approved,rows,nonce:'qa',done:()=>false});assert.match(html,/Customer email — Simulated · No email delivered/);assert.doesNotMatch(html,/Customer email — Sent/);
 f.restart();assert.equal((await f.j.load(s.id)).finished,true);await f.j.executeAuthorized(await f.j.load(s.id));assert.equal(f.provider.counts.sends,1);assert.equal((await f.j.canonical.load(owner,workspaceId)).companies[0].activities.length,1);
});
test('Wait stores visit, complete draft/attachment and commitments without Outlook action; later one authorized send, reminder not automatic',async t=>{
 const f=await setup(t),s=await start(f.j,true),fields=await approval(f.j,s,true);
 const done=await step(f.j,s,'authorize:wait',fields);assert.equal(done.finished,true);assert.equal(f.provider.calls.length,0);
 f.restart();let d=f.j.pending.find(s.id);assert.equal(d.status,'draft');assert.deepEqual(d.envelope.attachments,readFiles(files));
 d=await f.j.pending.update(s.id,new URLSearchParams({cmd:'remind',rev:d.rev}));assert.equal(f.provider.calls.length,0);
 d=await f.j.pending.update(s.id,new URLSearchParams({cmd:'save',rev:d.rev,subject:'Revised generator inspection'}));
 const send=new URLSearchParams({cmd:'send',rev:d.rev,digest:f.j.pending.digest(d)});
 await Promise.allSettled([f.j.pending.update(s.id,send),f.j.pending.update(s.id,send)]);
 assert.equal(f.j.pending.find(s.id).status,'simulated');assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);assert.equal([...f.provider.drafts.values()][0].subject,'Revised generator inspection');f.restart();assert.equal(f.j.pending.find(s.id).status,'simulated');assert.equal((await f.j.canonical.load(owner,workspaceId)).companies[0].activities.length,1);
});
test('uncertain Send Now remains pending and employer email activity not claimed; restart reconciles only, no duplicates',async t=>{
 const f=await setup(t,{uncertain:true}),s=await start(f.j),fields=await approval(f.j,s),locked=await step(f.j,s,'authorize',fields);
 assert.ok(!locked.finished);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
 const rows=await f.j.rows(locked);assert.equal(rows.find(r=>r.kind==='package').state,'pending');assert.equal(rows.find(r=>r.kind==='emailActivity').state,'pending');
 f.restart();f.provider.confirm();const finished=await step(f.j,await f.j.load(s.id),'resume');assert.equal(finished.finished,true);assert.equal(f.provider.counts.sends,1);assert.equal(f.provider.counts.creates,1);
});
test('bad attachment or changed body or missing scope blocks send; ambiguous preparation cannot retry creation',async t=>{
 for(const options of [{badAttachment:true},{mutateBody:true},{wrongScope:true},{lostPrepare:true}]){
  await t.test(JSON.stringify(options),async sub=>{
   const f=await setup(sub,options),s=await start(f.j),fields=await approval(f.j,s),locked=await step(f.j,s,'authorize',fields);assert.ok(!locked.finished);assert.equal(f.provider.counts.sends,0);
   const count=f.provider.counts.creates;f.restart();await step(f.j,await f.j.load(s.id),'resume');assert.equal(f.provider.counts.sends,0);assert.equal(f.provider.counts.creates,count);
  });
 }
});
test('deferred uncertain send remains in pending draft list until confirmed without resend',async t=>{
 const f=await setup(t,{uncertain:true}),s=await start(f.j),fields=await approval(f.j,s,true);await step(f.j,s,'authorize:wait',fields);
 let d=f.j.pending.find(s.id);d=await f.j.pending.update(s.id,new URLSearchParams({cmd:'send',rev:d.rev,digest:f.j.pending.digest(d)}));assert.equal(d.status,'uncertain');assert.equal(f.provider.counts.sends,1);
 f.restart();f.provider.confirm();d=f.j.pending.find(s.id);d=await f.j.pending.update(s.id,new URLSearchParams({cmd:'reconcile',rev:d.rev}));assert.equal(d.status,'simulated');assert.equal(f.provider.counts.sends,1);
});
