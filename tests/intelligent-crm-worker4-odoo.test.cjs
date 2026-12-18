'use strict';
const path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const root=path.resolve(__dirname,'..');
const {createOdooReadiness,lookupFixture}=require(path.join(root,'lib/intelligent-crm/odoo-readiness.cjs'));
const {createBridge}=require(path.join(root,'lib/intelligent-crm/working-bridge.cjs'));
const p={company:'546 Goat Herders',name:'Tony Ellis',email:'tony@example.invalid',site:'123 Main Street, Las Vegas, NV 89167'};
const employer=17;
const c={id:101,name:p.company,is_company:true,active:true,company_id:[employer,'Fictional owner'],parent_id:false,street:'123 Main Street',city:'Las Vegas',state_id:[1,'NV'],zip:'89167',write_date:'2026-12-17 12:00:00',privateHistory:'private-company-data-for-provider-only'};
const a={id:202,name:p.name,email:p.email,is_company:false,active:true,company_id:[employer,'Fictional owner'],parent_id:[101,p.company],write_date:'2026-12-17 12:01:00',privateHistory:'private-contact-data-for-provider-only'};
function boundary(responses){
 const calls=[];const lookup=createOdooReadiness({mode:'isolated-fixture',employerCompanyId:employer,searchRead:async q=>{
  assert.deepEqual(q.domain.slice(0,2),[['company_id','=',employer],['active','=',true]]);
  assert.deepEqual([q.model,q.method,q.limit],['res.partner','search_read',3]);
  assert.ok(!q.fields.includes('privateHistory'));calls.push(structuredClone(q));
  const value=responses[calls.length-1];if(value instanceof Error)throw value;
  if(!value)throw Error('Unexpected request');return structuredClone(value);
 }});
 return {calls,lookup};
}
test('offline provider returns only scoped IDs and version fingerprint; read only, no provider data leak',async()=>{
 const f=boundary([[c],[a],[a]]),ret=await lookupFixture(f.lookup,p);
 assert.equal(ret.status,'verified-offline');assert.equal(ret.companyId,c.id);assert.equal(ret.contactId,a.id);assert.equal(ret.employerCompanyId,employer);assert.match(ret.fingerprint,/^[a-f0-9]{64}$/);
 assert.deepEqual(Object.keys(ret).sort(),['companyId','contactId','employerCompanyId','fingerprint','status']);
 assert.doesNotMatch(JSON.stringify(ret),/privateHistory|private-company|private-contact|Tony|Goat Herders|\.invalid/);
 assert.equal(f.calls.length,3);assert.deepEqual(f.calls[0].domain.slice(2),[['is_company','=',true],['name','=ilike',p.company]]);
 assert.deepEqual(f.calls[1].domain.slice(2),[['is_company','=',false],['email','=ilike',p.email]]);
 assert.deepEqual(f.calls[2].domain.slice(2),[['is_company','=',false],['parent_id','=',c.id],['name','=ilike',p.name]]);
 const stale=boundary([[c],[a],[{...a,write_date:'2026-12-17 12:02:00'}]]);
 assert.equal((await stale.lookup.lookup(p)).status,'hold');
});
test('cross-scope, archived, malformed, duplicated and ambiguous records never verify',async()=>{
 for(const rows of [
  [[{...c,company_id:[999,'Wrong employer']}]],[[{...c,company_id:false}]],[[{...c,active:false}]],[[c,c]],
  [[c,{...c,id:102}]],[[c],[{...a,id:203,company_id:[999,'Other']}]],[[c],[a,{...a,id:203}]],[[c],[a],[a,{...a,id:203}]],
  [[c],[{...a,parent_id:[999,'Wrong site']}],[{...a,parent_id:[999,'Wrong site']}]],[[c],[{...a,name:'Wrong Contact'}],[{...a,name:'Wrong Contact'}]],
  [[{...c,city:'Reno'}],[a],[a]],[[{...c,name:'Wrong Company'}]],[[c],new Error('Provider unreachable')],
  [[{...c,is_company:'true'}]],[[{...c,id:0}]],[[{...c,write_date:''}]],[[c],[a],[{...a,email:'wrong@example.invalid'}]],[[c],[{...a,email:'wrong@example.invalid'}]]
 ]){
  const v=await boundary(rows).lookup.lookup(p);
  assert.ok(['hold','pending-unconnected','pending-review'].includes(v.status),JSON.stringify({rows:rows.map(r=>r instanceof Error?'error':r.map(x=>[x.id,x.name])),v}));
 }
});
test('contradictory cross-query role identities and malformed version fields fail closed',async()=>{
 const duplicate={...a,id:c.id,parent_id:[c.id,p.company]};
 const conflict=await boundary([[c],[duplicate],[duplicate]]).lookup.lookup(p);
 assert.notEqual(conflict.status,'verified-offline','same partner ID cannot represent both company and contact');
 for(const bad of ['not-a-date','2026-02-31 12:01:00','2026-12-17 88:01:00']){
  const v=await boundary([[{...c,write_date:bad}],[a],[a]]).lookup.lookup(p);
  assert.notEqual(v.status,'verified-offline','malformed version '+bad);
 }
});
test('missing entity remains pending; wildcard/invalid input issues zero provider queries',async()=>{
 assert.deepEqual(await boundary([[],[]]).lookup.lookup(p),{status:'pending-review',reason:'NO_COMPANY_IN_AUTHORIZED_SCOPE'});
 assert.deepEqual(await boundary([[c],[],[]]).lookup.lookup(p),{status:'pending-review',reason:'NO_CONTACT_IN_AUTHORIZED_SCOPE',companyId:c.id});
 for(const input of [{...p,email:'wrong'},{...p,company:'% wildcard'},{...p,name:'Missing _name'},{...p,name:''}]){
  const f=boundary([]);assert.equal((await f.lookup.lookup(input)).status,'hold');assert.equal(f.calls.length,0);
 }
 assert.throws(()=>createOdooReadiness({mode:'live',employerCompanyId:employer,searchRead:async()=>[]}),/DISABLED/);
 assert.throws(()=>lookupFixture({lookup:async()=>({status:'verified-live'})},p),/DISABLED/);
});
test('optional bridge signs provider match but cannot read/write personal CRM without permission or copy employer data',async()=>{
 const f=boundary([[c],[a],[a]]);
 let reads=0,writes=0;
 const b=createBridge({mode:'isolated-fixture',owner:'fictional-owner',workspaceId:'fictional-workspace',permitCustomerData:false,
  store:{load(){reads++;throw Error('Unexpected load')},mutate(){writes++;throw Error('Unexpected write')}},
  sender:{name:'Fictional Salesperson',email:'sales@example.invalid'},reviewKey:Buffer.alloc(32,1),verifyApproval:async()=>true,
  now:()=>Date.parse('2026-12-17T18:00:00Z'),employerLookup:f.lookup});
 let s=b.start();s=b.advance(s,'Tony Ellis, Site Manager at 546 Goat Herders. 123 Main Street, Las Vegas, NV 89167. Email: tony@example.invalid.');s=b.advance(s,'Tony wants a generator service quote. I need to inspect the generator before preparing pricing. Send him an email asking when he is available for a site visit.');
 const r=await b.review(s);assert.equal(r.canonical.status,'pending-permission');assert.equal(r.employer.status,'verified-offline');
 assert.doesNotMatch(JSON.stringify(r),/privateHistory|private-company|private-contact/);
 assert.equal(r.actions.find(x=>x.kind==='package').status,'pending-provider-authorization');
 assert.doesNotMatch(JSON.stringify(r.actions.find(x=>x.kind==='personalActivity')),/Tony|Goat Herders|101|202|example\.invalid/);
 await assert.rejects(b.recordCanonical(r,r.digest),/PERMITTED_EXISTING_CUSTOMER_REQUIRED/);assert.equal(reads,0);assert.equal(writes,0);assert.equal(f.calls.length,3);
});
