'use strict';
// Dormant server-only Odoo 17 transport. Never register it in a public route
// or pass a browser session, ordinary account password, or write-capable key.
// Enabling the connection requires an employer-approved dedicated read-only
// account and verified numerical company/user IDs. No implicit env activation.
const {randomUUID}=require('node:crypto');
const {createOdooReadiness}=require('./odoo-readiness.cjs');
const origin='https://www.ttpowergroup.com';
const validId=x=>Number.isSafeInteger(x)&&x>0;
const relation=x=>Array.isArray(x)&&validId(x[0])?x[0]:null;
const safeString=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const models=['res.partner','mail.activity'];
const salesActivityModels=['res.partner','crm.lead'];
const partnerFields=['id','name','email','is_company','parent_id','company_id','street','street2','city','state_id','zip','write_date','active'];
const activityFields=['id','company_id','user_id','activity_type_id','date_deadline','res_model','res_id','summary'];
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const fail=()=>{throw Error('ODOO_READ_ONLY_UNAVAILABLE');};
async function boundedJson(response){
 if(!response?.ok||!/^application\/(?:json|json-rpc)(?:\s*;|$)/i.test(response.headers.get('content-type')||''))fail();
 const reader=response.body?.getReader();if(!reader)fail();
 let total=0;const chunks=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>256*1024){await reader.cancel();fail();}chunks.push(Buffer.from(value));}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 }finally{reader.releaseLock();}
}
async function openOdooReadOnly(config,{fetchImpl=globalThis.fetch}={}){
 if(config?.mode!=='employer-approved-readonly'||config.origin!==origin||!safeString(config.database,128)||
   !safeString(config.login,254)||!safeString(config.apiKey,1024)||!validId(config.companyId)||!validId(config.expectedUid)||!validId(config.activityAssigneeUid)||
   !safeString(config.approvalReference,200)||typeof fetchImpl!=='function')throw Error('ODOO_READ_ONLY_DISABLED');
 // Copy scalar configuration; credentials remain private to the closure.
 const {database,login,apiKey,companyId,expectedUid,activityAssigneeUid}=config;
 const endpoint=origin+'/jsonrpc';
 const context=Object.freeze({allowed_company_ids:[companyId],active_test:true});
 async function call(service,method,args){
  const id=randomUUID();
  try{
   const response=await fetchImpl(endpoint,{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},
     redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(8000),
     body:JSON.stringify({jsonrpc:'2.0',method:'call',params:{service,method,args},id})});
   const data=await boundedJson(response);
   if(data?.jsonrpc!=='2.0'||data.id!==id||data.error||!Object.hasOwn(data,'result'))fail();
   return data.result;
  }catch{fail();} // Never propagate provider errors that may contain secrets.
 }
 // Only the fixed RPC methods below can reach the transport.
 const uid=await call('common','authenticate',[database,login,apiKey,{}]);
 if(uid!==expectedUid)fail();
 const exec=(model,method,args,kwargs={})=>call('object','execute_kw',[database,uid,apiKey,model,method,args,{...kwargs,context:structuredClone(context)}]);
 // Require server-side read-only ACLs, not merely the absence of client write
 // functions. Missing or non-boolean responses fail closed. Repeat per operation
 // to detect permission drift without caching a privileged session.
 async function verifyRights(){
  for(const m of models){
   if(await exec(m,'check_access_rights',['read'],{raise_exception:false})!==true)fail();
   for(const right of ['create','write','unlink'])if(await exec(m,'check_access_rights',[right],{raise_exception:false})!==false)fail();
  }
 }
 await verifyRights();
 const partnerSearch=async q=>{
  // The existing matcher is the only caller; still enforce domain and fields.
  if(q.model!=='res.partner'||q.method!=='search_read'||q.limit!==3||
    JSON.stringify(q.fields)!==JSON.stringify(partnerFields)||
    JSON.stringify(q.domain.slice(0,2))!==JSON.stringify([['company_id','=',companyId],['active','=',true]])||
    q.domain.length<4||q.domain.length>5)fail();
  for(const [f,op,v] of q.domain.slice(2)){
   if(f==='is_company'&&op==='='&&typeof v==='boolean')continue;
   if(f==='parent_id'&&op==='='&&validId(v))continue;
   if(['name','email'].includes(f)&&op==='=ilike'&&safeString(v,254)&&!/[\%_\\]/.test(v))continue;
   fail();
  }
  return exec('res.partner','search_read',[q.domain],{fields:partnerFields,limit:3});
 };
 const matcher=createOdooReadiness({mode:'isolated-fixture',employerCompanyId:companyId,searchRead:partnerSearch});
 return Object.freeze({
  async lookup(person){
   await verifyRights();
   const result=await matcher.lookup(person);
   // Fixture matcher status is translated only after real transport and ACL
   // preflight. A match is scoped readback, never permission for a CRM write.
   return result.status==='verified-offline'?{...result,status:'provider-readback'}:result;
  },
  async myActivities({through,limit=25}={}){
   if(!day(through)||!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('ODOO_ACTIVITY_QUERY_INVALID');
   await verifyRights();
   const rows=await exec('mail.activity','search_read',[[['company_id','=',companyId],['user_id','=',activityAssigneeUid],['date_deadline','<=',through],['res_model','in',salesActivityModels]]],{fields:activityFields,limit,order:'date_deadline asc,id asc'});
   if(!Array.isArray(rows)||rows.length>limit||new Set(rows.map(x=>x?.id)).size!==rows.length||
     rows.some(x=>!validId(x?.id)||relation(x.company_id)!==companyId||relation(x.user_id)!==activityAssigneeUid||!relation(x.activity_type_id)||
     !day(x.date_deadline)||x.date_deadline>through||!salesActivityModels.includes(x.res_model)||!validId(x.res_id)||
     x.summary!==false&&!(typeof x.summary==='string'&&x.summary.length<=1000)))fail();
   // Do not persist or return full customer records or unrelated activity notes.
   return rows.map(x=>({id:x.id,companyId,userId:activityAssigneeUid,activityTypeId:relation(x.activity_type_id),
     dueDate:x.date_deadline,recordModel:x.res_model,recordId:x.res_id,summary:x.summary||''}));
  }
 });
}
module.exports={openOdooReadOnly};
