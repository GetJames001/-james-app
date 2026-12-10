'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {practiceVisit,briefing,qaEnabled}=require('../lib/customer-activity/visit.cjs');
const {createHandler}=require('../lib/routes/customer-activity.js');
const {createHandler:createVoice}=require('../lib/routes/voice.js');
const env={VERCEL_ENV:'preview',VERCEL_URL:'james-isolated-qa-1bd8f93-example-james-cb7a.vercel.app',VERCEL_GIT_COMMIT_REF:'qa/core-conversation-review-20261208',OPENAI_API_KEY:'fixture'};
const scope={accountId:'fixture',conversationId:'fixture',generation:1};
function response(){return {setHeader(){},status(n){this.code=n;return this;},json(value){this.value=value;return this;},send(value){this.value=value;return this;}};}
const request=body=>({method:'POST',headers:{'content-type':'application/json'},body});

test('briefing returns dated history only for the exact customer and site',()=>{
 const {appointment,document}=practiceVisit();
 const result=briefing(appointment,document);
 assert.equal(result.visit.customerId,'practice-west');
 assert.deepEqual(result.history.map(a=>a.notes),['West site asked about generator filter lead times.']);
 assert.equal(briefing({...appointment,location:''},document).status,'appointment_details_required');
 assert.equal(briefing({...appointment,title:'Different customer'},document).status,'site_unconfirmed');
 document.customers.push({...document.customers[1],id:'another'});
 assert.equal(briefing(appointment,document).status,'ambiguous_site');
});
test('practice uses no customer store and exposes neither production nor the working Preview',async()=>{
 const store={load:assert.fail,commit:assert.fail};
 for(const [settings,code] of [[env,200],[{...env,VERCEL_ENV:'production'},404],[{...env,VERCEL_URL:'working.vercel.app'},404],[{...env,VERCEL_GIT_COMMIT_REF:'main'},404]]){
  const handler=createHandler({env:settings,store,identity:()=>scope.accountId,authorize:()=>true});
  const res=response();
  await handler(request({type:'visit_briefing',practice:true}),res);
  assert.equal(res.code,code);
  assert.equal(qaEnabled(settings),code===200);
 }
});
test('standard QA briefing reads only the current owner and never calls commit',async()=>{
 const {appointment,document}=practiceVisit();
 const handler=createHandler({env,store:{load:async owner=>{assert.equal(owner,'owner-a');return document;},commit:assert.fail},authorize:()=>true,identity:()=>'owner-a'});
 const res=response();await handler(request({type:'visit_briefing',appointment}),res);
 assert.equal(res.value.visit.appointmentId,appointment.id);
 assert.equal(res.value.visit.customerId,'practice-west');
});
test('practice negotiation exposes only briefing, draft and silent-yield tools; rejects other deployments before touching a provider',async()=>{
 let calls=0;
 const options={store:{execute:async()=>({...scope,status:'ready'})},identity:()=>scope.accountId,authorize:()=>true,fetchImpl:async(url,{body})=>{
  calls++;const session=JSON.parse(body.get('session'));assert.deepEqual(session.tools.map(t=>t.name),['read_customer_visit','draft_visit_followup','wait_for_user']);return {ok:true,text:async()=>'v=0 answer'};
 }};
 const input=request({sdp:'v=0 fixture',scope,voice:'marin',practiceVisit:true});
 for(const [settings,code] of [[env,200],[{...env,VERCEL_ENV:'production'},404]]){
  const res=response();await createVoice({...options,env:settings})(input,res);assert.equal(res.code,code);
 }
 assert.equal(calls,1);
});
