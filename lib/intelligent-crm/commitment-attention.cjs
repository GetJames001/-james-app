'use strict';
const {hash,normal}=require('../customer-database/model.cjs');
const {plan}=require('./field-dialog.cjs');
const tidy=x=>normal(String(x||'')).replace(/[.,]/g,' ').replace(/\s+/g,' ').trim();
// Group equivalent open inspection/quote commitments for attention only. No
// destructive merge or changes to completion semantics. Tasks with different
// details, dates, options or customer/site identities remain separate. Generic
// tasks and email drafts are not grouped: their purpose may be independent.
function attention(store){
 const output=[],groups=new Map();
 for(const s of store.all()){
  const name=s.person?.company||'Customer visit';
  if(!s.finished){
   if(s.person||s.draft?.trim())output.push({id:s.id,label:(s.locked?'Resume authorized actions':'Resume Draft')+' — '+name});
   continue;
  }
  for(const [i,a] of plan(s).entries()){
   if(a.kind!=='task'||a.awaiting==='email-draft'||store.done(s,i))continue;
   const item={id:s.id,index:i,label:name+' — '+a.label,visitDate:s.visitDate,notes:s.notes};
   // Only persistent quote/inspection work with known company, contact and
   // site is grouped. Keep different action details/options separate. Free-text visit notes stay visible inside the related-visit group.
   // Group presentation only; never infer that distinct underlying tasks are identical.
   const p=s.person||{},c=s.match?.review?.canonical;
   if(!['customer-confirmation','inspection','quote-review'].includes(a.awaiting)||!p.company||!p.name||!p.site||!s.notes){output.push(item);continue;}
   const identity={company:c?.companyId||tidy(p.company),contact:c?.contactId||tidy(p.email||p.name),site:tidy(p.site),
    person:tidy(p.name),email:tidy(p.email),action:a};
   const k=hash(identity);
   let group=groups.get(k);
   if(!group){group={...item,members:[item]};groups.set(k,group);output.push(group);}
   else group.members.push(item);
  }
 }
 return output;
}
module.exports={attention};
