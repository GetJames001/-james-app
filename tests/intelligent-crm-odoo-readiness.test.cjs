'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOdooReadiness,lookupFixture}=require('../lib/intelligent-crm/odoo-readiness.cjs');
const person={company:'546 Goat Herders',name:'Tony Ellis',email:'tony@example.invalid',site:'123 Main Street, Las Vegas, NV 89167'};
const scope=17,company={id:101,name:person.company,is_company:true,active:true,company_id:[scope,'Fictional Employer'],parent_id:false,street:'123 Main Street',city:'Las Vegas',state_id:[1,'NV'],zip:'89167',write_date:'2026-12-17 12:00:00'};
const contact={id:202,name:person.name,email:person.email,is_company:false,active:true,company_id:[scope,'Fictional Employer'],parent_id:[101,person.company],write_date:'2026-12-17 12:01:00'};
function fixture(records=[company,contact]){
 const calls=[];const boundary=createOdooReadiness({mode:'isolated-fixture',employerCompanyId:scope,searchRead:async q=>{
  calls.push(q);assert.equal(q.model,'res.partner');assert.equal(q.method,'search_read');assert.equal(q.limit,3);
  assert.deepEqual(q.domain.slice(0,2),[['company_id','=',scope],['active','=',true]]);
  return records.filter(r=>q.domain.every(([f,op,v])=>{
   const x=Array.isArray(r[f])?r[f][0]:r[f];return op==='=ilike'?String(x).toLowerCase()===v.toLowerCase():x===v;
  })).slice(0,q.limit);
 }});
 return {boundary,calls};
}
test('read-only fictional employer lookup finds repeat identity, returns IDs only and no writes',async()=>{
 const {boundary,calls}=fixture();const first=await lookupFixture(boundary,person),second=await boundary.lookup(person);
 assert.equal(first.status,'verified-offline');assert.deepEqual(first,second);assert.equal(first.companyId,101);assert.equal(first.contactId,202);
 assert.deepEqual(Object.keys(first).sort(),['companyId','contactId','employerCompanyId','fingerprint','status']);
 assert.equal(calls.length,6);
});
test('no record in authorized company scope is pending, never an instruction to create',async()=>{
 assert.deepEqual(await fixture([]).boundary.lookup(person),{status:'pending-review',reason:'NO_COMPANY_IN_AUTHORIZED_SCOPE'});
 assert.deepEqual(await fixture([company]).boundary.lookup(person),{status:'pending-review',reason:'NO_CONTACT_IN_AUTHORIZED_SCOPE',companyId:101});
});
test('duplicates, mismatched company, contact, location, and unavailable data fail closed',async()=>{
 for(const records of [[company,contact,{...contact,id:203}],[company,{...contact,parent_id:[999,'Other Company']}],[company,{...contact,email:'other@example.invalid'}],[company,{...contact,name:'Other Contact'}],[{...company,street:'456 Main Street'},contact],[{...company,id:102},company,contact]]){
  assert.equal((await fixture(records).boundary.lookup(person)).status,'hold');
 }
});
test('wrong scope, malformed result, error and unverified real mode cannot pass',async()=>{
 const args={employerCompanyId:scope,searchRead:async()=>[{...company,company_id:[999,'Other']}]};
 assert.throws(()=>createOdooReadiness({...args,mode:'live'}),/DISABLED/);
 assert.throws(()=>lookupFixture({lookup:async()=>({status:'verified-live'})},person),/DISABLED/);
 assert.equal((await createOdooReadiness({...args,mode:'isolated-fixture'}).lookup(person)).status,'pending-unconnected');
 assert.equal((await createOdooReadiness({mode:'isolated-fixture',employerCompanyId:scope,searchRead:async()=>{throw Error('offline')}}).lookup(person)).status,'pending-unconnected');
});
