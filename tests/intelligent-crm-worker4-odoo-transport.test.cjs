'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const original=globalThis.fetch;let actualFetches=0;
globalThis.fetch=async()=>{actualFetches++;throw new Error('NETWORK_FORBIDDEN')};
const {openOdooReadOnly}=require('../lib/intelligent-crm/odoo-readonly-transport.cjs');
const cfg={mode:'employer-approved-readonly',origin:'https://www.ttpowergroup.com',database:'fictional',login:'qa@example.invalid',apiKey:'fake-test-only-not-key',companyId:17,expectedUid:31,activityAssigneeUid:42,approvalReference:'fictional-approval'};
const json=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
function mock({override=()=>undefined,activities=[]}={}){
 const calls=[];
 return {calls,fetchImpl:async(url,req)=>{
  a.equal(url,cfg.origin+'/jsonrpc');a.equal(req.redirect,'error');a.equal(req.credentials,'omit');a.equal(req.cache,'no-store');a.equal(req.method,'POST');const b=JSON.parse(req.body);calls.push(b);
  const {id,params:{service,method,args}}=b;
  const over=override(b,calls.length);if(over!==undefined)return over;
  let result;
  if(service==='common'){a.equal(method,'authenticate');result=31;}
  else{
   a.equal(service,'object');a.equal(method,'execute_kw');
   a.deepEqual(args.slice(0,3),[cfg.database,cfg.expectedUid,cfg.apiKey]);
   a.deepEqual(args[6].context,{allowed_company_ids:[cfg.companyId],active_test:true});
   if(args[4]==='check_access_rights')result=args[5][0]==='read';
   else if(args[4]==='search_read'&&args[3]==='mail.activity')result=activities;
   else if(args[4]==='search_read'&&args[3]==='res.partner')result=[];
   else a.fail('Unexpected provider RPC');
  }
  return json({jsonrpc:'2.0',id,result});
 }};
}
test('transport import leaves network disabled, invalid activation cannot call default fetch',async()=>{
 a.equal(actualFetches,0);await a.rejects(openOdooReadOnly({...cfg,mode:'no'}),/DISABLED/);a.equal(actualFetches,0);
});
test('malformed media, oversized payload, mismatched ID, nonboolean ACL, RPC errors reject with no secret exposure',async()=>{
 for(const override of [
  ()=>new Response('{}',{headers:{'content-type':'text/html'}}),
  (b)=>json({jsonrpc:'2.0',id:b.id,result:'x'.repeat(262145)}),
  ()=>json({jsonrpc:'2.0',id:'stale',result:31}),
  (b,n)=>n===1?undefined:json({jsonrpc:'2.0',id:b.id,result:'false'}),
  (b)=>json({jsonrpc:'2.0',id:b.id,error:{message:cfg.apiKey}})
 ]){
  const f=mock({override});
  await a.rejects(openOdooReadOnly(cfg,f),e=>e.message==='ODOO_READ_ONLY_UNAVAILABLE'&&!e.message.includes(cfg.apiKey));
  a.equal(f.calls.some(x=>x.params.args[4]==='search_read'),false);
 }
});
test('activity limits and date range fail closed, and client changes cannot alter closure scope',async()=>{
 const f=mock();const local={...cfg},t=await openOdooReadOnly(local,f);
 const n=f.calls.length;for(const arg of [{through:'2026-12-18',limit:0},{through:'2026-12-18',limit:51},{through:'not-a-date'},{through:'2026-02-30'}])await a.rejects(t.myActivities(arg),/INVALID/);
 a.equal(f.calls.length,n);
 local.companyId=999;local.expectedUid=999;local.activityAssigneeUid=999;local.apiKey='unsafe';
 await t.myActivities({through:'2026-12-18',limit:1});
 const search=f.calls.at(-1).params.args;
 a.ok(search[5][0].some(x=>x[0]==='company_id'&&x[2]===17));a.ok(search[5][0].some(x=>x[0]==='user_id'&&x[2]===42));
 a.deepEqual(Object.keys(t).sort(),['lookup','myActivities']);a.ok(Object.isFrozen(t));
});
test.after(()=>{a.equal(actualFetches,0);globalThis.fetch=original;});
