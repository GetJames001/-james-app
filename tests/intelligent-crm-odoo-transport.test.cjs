'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openOdooReadOnly}=require('../lib/intelligent-crm/odoo-readonly-transport.cjs');
const cfg={mode:'employer-approved-readonly',origin:'https://www.ttpowergroup.com',database:'fictional',login:'qa@example.invalid',apiKey:'fake-non-secret',companyId:17,expectedUid:31,activityAssigneeUid:42,approvalReference:'fictional-test-only'};
const p={company:'546 Goat Herders',name:'Tony Ellis',email:'tony@example.invalid',site:'123 Main Street, Las Vegas, NV 89167'};
const company={id:101,name:p.company,is_company:true,active:true,company_id:[17,'Fixture'],parent_id:false,street:'123 Main Street',city:'Las Vegas',state_id:[1,'NV'],zip:'89167',write_date:'2026-12-17 12:00:00'};
const contact={id:202,name:p.name,email:p.email,is_company:false,active:true,company_id:[17,'Fixture'],parent_id:[101,p.company],write_date:'2026-12-17 12:01:00'};
const act={id:700,company_id:[17,'Fixture'],user_id:[42,'Fictional Salesperson'],activity_type_id:[3,'Call'],date_deadline:'2026-12-18',res_model:'res.partner',res_id:202,summary:'Fictional follow-up'};
function fake({uid=31,rights={},records=[company,contact],activities=[act],mutateResponse,networkError=false}={}){
 const calls=[];
 const fetchImpl=async(url,req)=>{
   assert.equal(url,'https://www.ttpowergroup.com/jsonrpc');
   assert.equal(req.redirect,'error');assert.equal(req.credentials,'omit');assert.equal(req.cache,'no-store');
   if(networkError)throw Error('secret '+cfg.apiKey);
   const {params,id,jsonrpc,method}=JSON.parse(req.body);
   assert.equal(jsonrpc,'2.0');assert.equal(method,'call');calls.push(params);
   const a=params.args;let result;
   if(params.service==='common'){
    assert.equal(params.method,'authenticate');assert.deepEqual(a,[cfg.database,cfg.login,cfg.apiKey,{}]);result=uid;
   }else{
    assert.equal(params.service,'object');assert.equal(params.method,'execute_kw');assert.deepEqual(a.slice(0,3),[cfg.database,31,cfg.apiKey]);
    const [,,,model,m,args,kw]=a;assert.deepEqual(kw.context,{allowed_company_ids:[17],active_test:true});
    if(m==='check_access_rights')result=rights[model+':'+args[0]]??(args[0]==='read');
    else if(m==='search_read'){
      assert.ok(['res.partner','mail.activity'].includes(model));
      if(model==='res.partner'){
       assert.deepEqual(args[0].slice(0,2),[['company_id','=',17],['active','=',true]]);
       result=records.filter(r=>args[0].every(([f,op,v])=>{const x=Array.isArray(r[f])?r[f][0]:r[f];return op==='=ilike'?String(x).toLowerCase()===v.toLowerCase():x===v;})).slice(0,kw.limit);
      }else{
       assert.deepEqual(args,[[['company_id','=',17],['user_id','=',42],['date_deadline','<=','2026-12-18'],['res_model','in',['res.partner','crm.lead']]]]);
       result=activities;
      }
    }else assert.fail('Unexpected RPC method '+m);
   }
   let data={jsonrpc:'2.0',id,result};
   if(mutateResponse)data=mutateResponse(data,params);
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
 };
 return {fetchImpl,calls};
}
test('verified read-only auth, repeat customer matching, scoped activity read; no write method',async()=>{
 const f=fake(),transport=await openOdooReadOnly(cfg,f);
 assert.deepEqual(Object.keys(transport).sort(),['lookup','myActivities']);
 const r=await transport.lookup(p);assert.equal(r.status,'provider-readback');assert.equal(r.contactId,202);
 assert.deepEqual(await transport.lookup(p),r);
 assert.deepEqual(await transport.myActivities({through:'2026-12-18'}),[{id:700,companyId:17,userId:42,activityTypeId:3,dueDate:'2026-12-18',recordModel:'res.partner',recordId:202,summary:'Fictional follow-up'}]);
 assert.equal(f.calls.filter(x=>x.service==='object'&&x.args[4]==='search_read').length,7);
 assert.equal(f.calls.some(x=>x.service==='object'&&!['search_read','check_access_rights'].includes(x.args[4])),false);
 assert.ok(!JSON.stringify(r).includes(cfg.apiKey));
});
test('missing approval, wrong origin, UID mismatch, and any writable or missing right fail before reading records',async()=>{
 const f=fake();
 for(const c of [{...cfg,mode:'live'},{...cfg,approvalReference:''},{...cfg,origin:'https://other.example.invalid'}, {...cfg,companyId:0},{...cfg,activityAssigneeUid:0}])await assert.rejects(openOdooReadOnly(c,f),/DISABLED/);
 assert.equal(f.calls.length,0);
 for(const options of [{uid:88},{rights:{'res.partner:write':true}},{rights:{'mail.activity:create':true}},{rights:{'res.partner:unlink':true}},{rights:{'mail.activity:read':false}},{mutateResponse:(r,p)=>p.args?.[4]==='check_access_rights'?{...r,result:null}:r}]){
  const z=fake(options);await assert.rejects(openOdooReadOnly(cfg,z),/UNAVAILABLE/);assert.ok(!z.calls.some(c=>c.args?.[4]==='search_read'));
 }
});
test('provider ambiguity holds and wrong-scope/malformed activity results are rejected',async()=>{
 const f=fake({records:[company,contact,{...contact,id:203}]});
 assert.equal((await (await openOdooReadOnly(cfg,f)).lookup(p)).status,'hold');
 for(const activities of [[{...act,user_id:[99,'Other']}],[{...act,user_id:[31,'Integration Account']}],[{...act,company_id:[99,'Other']}],[{...act,date_deadline:'2026-12-19'}],[{...act,res_model:'hr.employee'}],[act,act],[{...act,date_deadline:'2026-02-30'}]]){
  const t=await openOdooReadOnly(cfg,fake({activities}));await assert.rejects(t.myActivities({through:'2026-12-18'}),/UNAVAILABLE/);
 }
});
test('permission changes fail closed, provider errors redacted, and invalid activity request never reaches provider',async()=>{
 const rights={},f=fake({rights});const t=await openOdooReadOnly(cfg,f);
 const n=f.calls.length;await assert.rejects(t.myActivities({through:'2026-02-30'}),/INVALID/);assert.equal(f.calls.length,n);
 rights['res.partner:write']=true;await assert.rejects(t.lookup(p),/UNAVAILABLE/);assert.ok(!f.calls.some(c=>c.args?.[4]==='search_read'));
 await assert.rejects(openOdooReadOnly(cfg,fake({networkError:true})),e=>e.message==='ODOO_READ_ONLY_UNAVAILABLE'&&!e.message.includes(cfg.apiKey));
 await assert.rejects(openOdooReadOnly(cfg,fake({mutateResponse:r=>({...r,id:'wrong'})})),/UNAVAILABLE/);
});
