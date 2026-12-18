'use strict';
// Candidate only. Not registered in the James gateway; no network/provider construction.
// Reuses the accepted dialogue/composer and the existing canonical customer database model.
const {randomUUID,createHmac}=require('node:crypto');
const model=require('../customer-database/model.cjs');
const {activity}=require('../customer-activity/records.cjs');
const dialog=require('./field-dialog.cjs');
const composer=require('./composer.cjs');
const {localDay}=require('./field-schedule.cjs');
const error=code=>{throw Object.assign(Error(code),{code});};
const norm=model.normal;
const phone=x=>String(x||'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'');
const email=x=>norm(x);
const copy=x=>structuredClone(x);
function match(doc,p){
 const companies=doc.companies.filter(c=>norm(c.name)===norm(p.company));
 const hits=doc.companies.flatMap(c=>c.contacts.filter(a=>
   (p.email&&email(a.email)===email(p.email))||(phone(p.phone)&&phone(a.phone)===phone(p.phone))||
   (companies.includes(c)&&norm(a.name)===norm(p.name))).map(a=>({c,a})));
 if(companies.length>1||hits.length>1) return {status:'hold',reason:'AMBIGUOUS_CUSTOMER'};
 const h=hits[0],c=companies[0];
 if(h&&(h.c!==c||norm(h.a.name)!==norm(p.name)||
   (h.a.email&&p.email&&email(h.a.email)!==email(p.email))||
   (phone(h.a.phone)&&phone(p.phone)&&phone(h.a.phone)!==phone(p.phone)))) return {status:'hold',reason:'CONTACT_CONFLICT'};
 if(!c)return {status:'new-company-pending'};
 if(p.site&&c.locations.length){
   const site=norm(p.site).replace(/[.,]/g,' ').replace(/\s+/g,' ').trim();
   const locations=c.locations.map(l=>norm([l.address,l.city,l.state,l.postal_code,l.country].filter(Boolean).join(' ')).replace(/[.,]/g,' ').replace(/\s+/g,' ').trim());
   if(!locations.includes(site))return {status:'hold',reason:'SITE_REVIEW_REQUIRED'};
 }
 if(!h)return {status:'new-contact-pending',companyId:c.id};
 return {status:'existing',companyId:c.id,contactId:h.a.id,contactName:h.a.name,contactEmail:h.a.email||'',fingerprint:model.hash(c)};
}
function createBridge({mode,store,owner,workspaceId,permitCustomerData=false,sender,reviewKey,verifyApproval,now=()=>Date.now(),newId=randomUUID,employerLookup=null}){
 // Until separate release authorization, only local injected fictional stores are used.
 if(mode!=='isolated-fixture'||typeof verifyApproval!=='function'||!Buffer.isBuffer(reviewKey)||reviewKey.length<32||!store||typeof owner!=='string'||!owner.trim()||!workspaceId||!sender?.name||!sender?.email)error('INTEGRATION_DISABLED');
 model.id(workspaceId);
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender.email)||/[\r\n]/.test(sender.name))error('SENDER_NOT_CONFIGURED');
 const sign=body=>createHmac('sha256',reviewKey).update(JSON.stringify({owner,workspaceId,body})).digest('hex');
 const trustedSender=Object.freeze({name:sender.name,email:sender.email,label:'Configured sender — not verified live'});
 function start(){const occurredAt=new Date(now()).toISOString();return {id:newId(),occurredAt,visitDate:localDay(Date.parse(occurredAt)),flowVersion:2,composerVersion:2,emailReviewVersion:1,actionFirst:true,refinedReview:true,finalDocumentation:true,destination:'Odoo',sender:copy(trustedSender),tasks:[],turns:[]};}
 function advance(draft,text){const s=copy(draft);const step=dialog.question(s);if(step==='review')error('REVIEW_REQUIRED');dialog.interpret(s,step,text);return s;}
 async function review(draft){
  const s=copy(draft);
  if(!s.visitDate||s.visitDate!==localDay(Date.parse(s.occurredAt))||Date.parse(s.occurredAt)>now()||s.destination!=='Odoo'||JSON.stringify(s.sender)!==JSON.stringify(trustedSender))error('INVALID_CONTEXT');
  if(dialog.question(s)!=='review')error('INCOMPLETE_VISIT');
  const d=composer.intent(s)?composer.draft(s):null;
  if(d&&composer.validate(s,d,{waiting:s.emailReviewVersion&&s.emailMode==='wait'}))error('EMAIL_REVIEW_REQUIRED');
  const doc=permitCustomerData?await store.load(owner,workspaceId):null;
  const hit=permitCustomerData?match(doc,s.person):{status:'pending-permission'};
  const actions=dialog.plan(s).filter(a=>!['visit','emailActivity'].includes(a.kind)).map(a=>{
   if(a.kind==='package')return {...a,label:'Send reviewed email',status:'pending-provider-authorization',recipientStatus:hit.status==='existing'&&hit.contactEmail&&email(hit.contactEmail)===email(a.to)?'matches-canonical-reference-not-provider-verified':'recipient-verification-needed'};
   if(a.kind==='personalActivity')return {...a,status:'pending-permitted-commitment-storage'};
   return {...a,status:'pending'};
  });
  // Do not confuse a known contact in James with an employer provider match.
  // The optional isolated lookup tests the provider boundary without
  // registering any live transport. A match is not a write or permission to write.
  const employer=employerLookup?await require('./odoo-readiness.cjs').lookupFixture(employerLookup,s.person):{status:'pending-unconnected'};
  const body={id:s.id,occurredAt:s.occurredAt,visitDate:s.visitDate,person:s.person,notes:s.notes,canonical:{...hit,revision:doc?.revision??null},employer,actions,sender:copy(trustedSender)};
  return {...body,digest:sign(body)};
 }
 // Called only after an external trusted authorization boundary. Offline fixture tests
 // exercise actual canonical CAS/readback; never calls employer CRM or email.
 async function recordCanonical(reviewed,approval){
  if(!permitCustomerData||reviewed.canonical.status!=='existing')error('PERMITTED_EXISTING_CUSTOMER_REQUIRED');
  const {digest,...body}=reviewed;
  if(sign(body)!==digest)error('REVIEW_CHANGED');
  if(!await verifyApproval({owner,workspaceId,digest,visitId:body.id,approval}))error('AUTHORIZATION_REQUIRED');
  const h=body.canonical,operationId='visit-'+model.hash(body.id).slice(0,32),fingerprint=model.hash({kind:'guided-visit',digest});
  const a=activity({id:operationId,customerId:h.companyId,contactId:h.contactId,contactName:h.contactName,occurredAt:body.occurredAt,outcome:'met',notes:body.notes});
  const result=await store.mutate(owner,workspaceId,h.revision,doc=>{
   const prior=doc.operations.find(x=>x.id===operationId);
   if(prior){if(prior.kind!=='guided-visit'||prior.fingerprint!==fingerprint)error('OPERATION_ID_REUSED');return {document:doc,receipt:prior.receipt,replayed:true};}
   const found=match(doc,body.person);
   if(found.status!=='existing'||found.fingerprint!==h.fingerprint||found.contactId!==h.contactId||doc.revision!==h.revision)error('REVIEW_CHANGED');
   const next=model.clone(doc),c=next.companies.find(x=>x.id===h.companyId);
   if(next.companies.some(x=>x.activities.some(v=>v.id===a.id)))error('ACTIVITY_ID_EXISTS');
   if(Date.parse(a.occurredAt)>now())error('INVALID_TIMESTAMP');
   c.activities.push(a);c.revision++;c.history.push({kind:'reported_activity',activityId:a.id,at:new Date(now()).toISOString()});
   const item=next.dailyLists?.find(l=>l.date===body.visitDate)?.items.find(i=>i.companyId===c.id);if(item)item.status='recorded';
   next.version=2;next.revision++;const receipt={activityId:a.id,companyId:c.id};
   next.operations.push({id:operationId,kind:'guided-visit',fingerprint,receipt});model.validate(next);return {document:next,receipt};
  });
  const readback=await store.load(owner,workspaceId);
  const actual=readback.companies.find(c=>c.id===h.companyId)?.activities.filter(v=>v.id===a.id)||[];
  if(actual.length!==1||model.hash(actual[0])!==model.hash(a))error('READBACK_UNVERIFIED');
  return {status:'verified-offline',replayed:!!result.replayed,receipt:result.receipt};
 }
 return {start,advance,review,recordCanonical};
}
module.exports={createBridge,match};
