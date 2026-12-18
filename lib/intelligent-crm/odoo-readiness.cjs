'use strict';
// Provider boundary for an employer-approved read-only Odoo transport.
// No URL, credentials, network client, mutation method, or runtime enablement.
// Only a network-denied fixture may currently construct it. A future real
// transport requires verified employer permission, scope, schema and access.
const {hash,normal}=require('../customer-database/model.cjs');
const norm=x=>normal(String(x||''));
const site=x=>norm(x).replace(/[.,]/g,' ').replace(/\s+/g,' ').trim();
const validId=x=>Number.isSafeInteger(x)&&x>0;
const validVersion=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(x))return false;
 const iso=x.replace(' ','T')+'Z',ms=Date.parse(iso);
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,19).replace('T',' ')===x;
};
const manyId=x=>Array.isArray(x)&&validId(x[0])?x[0]:null;
const fields=['id','name','email','is_company','parent_id','company_id','street','street2','city','state_id','zip','write_date','active'];
const limit=3;
const fixtures=new WeakSet();
const blocked=reason=>({status:'pending-unconnected',reason});
const held=reason=>({status:'hold',reason});
const pending=(reason,extra={})=>({status:'pending-review',reason,...extra});
function createOdooReadiness({mode,employerCompanyId,searchRead}={}){
 if(mode!=='isolated-fixture'||!validId(employerCompanyId)||typeof searchRead!=='function')throw Error('ODOO_READ_ONLY_DISABLED');
 const scope=Object.freeze([['company_id','=',employerCompanyId],['active','=',true]]);
 async function query(domain){
  const rows=await searchRead({model:'res.partner',method:'search_read',domain:[...structuredClone(scope),...domain],fields:[...fields],limit});
  // An incomplete/malformed/out-of-scope response may not justify a match.
  if(!Array.isArray(rows)||rows.length>limit||new Set(rows.map(x=>x?.id)).size!==rows.length||
     rows.some(x=>!validId(x?.id)||manyId(x.company_id)!==employerCompanyId||x.active!==true||
       typeof x.name!=='string'||!validVersion(x.write_date)||typeof x.is_company!=='boolean'))throw Error('ODOO_READBACK_UNVERIFIED');
  return rows;
 }
 async function lookup(person){
  const company=String(person?.company||'').trim(),name=String(person?.name||'').trim(),email=String(person?.email||'').trim().toLowerCase();
  if(!company||!name||/[%_\\]/.test(company+name+email)||company.length>250||name.length>250||email.length>254||email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return held('CONTACT_DETAILS_REQUIRED');
  try{
   const companies=await query([['is_company','=',true],['name','=ilike',company]]);
   if(companies.some(x=>!x.is_company||norm(x.name)!==norm(company)))return held('EMPLOYER_COMPANY_CONFLICT');
   if(companies.length>1)return held('AMBIGUOUS_EMPLOYER_COMPANY');
   // Independently check email across the authorized employer scope, so a
   // matching email under a different company never becomes a new record.
   const matches=email?await query([['is_company','=',false],['email','=ilike',email]]):[];
   if(matches.some(x=>x.is_company||norm(x.email)!==email))return held('EMPLOYER_CONTACT_CONFLICT');
   if(matches.length>1)return held('AMBIGUOUS_EMPLOYER_CONTACT');
   const c=companies[0],hit=matches[0];
   if(!c)return hit?held('EMPLOYER_CONTACT_CONFLICT'):pending('NO_COMPANY_IN_AUTHORIZED_SCOPE');
   const sameName=await query([['is_company','=',false],['parent_id','=',c.id],['name','=ilike',name]]);
   if(sameName.some(x=>x.is_company||manyId(x.parent_id)!==c.id||norm(x.name)!==norm(name)))return held('EMPLOYER_CONTACT_CONFLICT');
   if(sameName.length>1)return held('AMBIGUOUS_EMPLOYER_CONTACT');
   if(hit&&(hit.id===c.id||manyId(hit.parent_id)!==c.id||norm(hit.name)!==norm(name)||sameName[0]?.id!==hit.id||sameName[0]?.write_date!==hit.write_date))return held('EMPLOYER_CONTACT_CONFLICT');
   if(person.site){
    const actual=[c.street,c.street2,c.city,c.state_id?.[1],c.zip].filter(Boolean).join(' ');
    if(!actual||site(actual)!==site(person.site))return held('EMPLOYER_SITE_REVIEW_REQUIRED');
   }
   if(!sameName.length)return pending('NO_CONTACT_IN_AUTHORIZED_SCOPE',{companyId:c.id});
   const contact=sameName[0];
   if(contact.id===c.id)return held('EMPLOYER_CONTACT_CONFLICT');
   if(!email||!hit||norm(contact.email)!==email)return held('EMPLOYER_EMAIL_REVIEW_REQUIRED');
   // Return only scoped provider IDs and a version fingerprint, not the
   // employer-owned record or contact history to James's personal database.
   return {status:'verified-offline',companyId:c.id,contactId:contact.id,employerCompanyId,
    fingerprint:hash({companyId:c.id,companyVersion:c.write_date,contactId:contact.id,contactVersion:contact.write_date})};
  }catch{return blocked('EMPLOYER_LOOKUP_UNAVAILABLE');}
 }
 const boundary=Object.freeze({lookup});fixtures.add(boundary);return boundary;
}
const lookupFixture=(boundary,person)=>{if(!fixtures.has(boundary))throw Error('ODOO_READ_ONLY_DISABLED');return boundary.lookup(person);};
module.exports={createOdooReadiness,lookupFixture};
