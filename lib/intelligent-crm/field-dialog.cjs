'use strict';
const {date,clock,schedule,display,anchor,hasDate}=require('./field-schedule.cjs');
const composer=require('./composer.cjs');
const email=/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
function contact(t){
  const address=t.match(email)?.[0]||'';
  const site=t.match(/\b\d{1,6}\s+[^,;.\n]+?\b(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Boulevard|Blvd\.?)(?:,\s*[A-Za-z][A-Za-z '-]{0,70}(?:\s+\d{5}(?:-\d{4})?)?(?=\s*[,;.\n]|$))?(?:,\s*(?:[A-Z]{2}|Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia)(?:\s+\d{5}(?:-\d{4})?)?(?=\s*[,;.\n]|$))?/i)?.[0]||'';
  const phone=t.replace(site,'').match(/(?:\+?\d|\(\d)[\d ().-]{8,}\d/)?.[0]||'';
  const lines=t.replace(email,'').replace(site,'').replace(phone,'').replace(/^(?:I\s+)?(?:just\s+)?(?:met(?: with)?|spoke (?:to|with)|visited)\s+/i,'')
    .split(/\s+(?:at|from|with|for|of)\s+|\s*[,;\n|]\s*|[.!]\s+/i)
    .map(x=>x.trim().replace(/[.!]$/,'')).filter(Boolean);
  const role=lines.find(x=>/\b(manager|director|owner|president|buyer|sales rep|engineer|ceo)\b/i.test(x))||'';
  const [name='',company='']=lines.filter(x=>x!==role);
  return {name,company,role,email:address,phone,...(site?{site}:{})};
}
const prefix=/^(?:(?:i|we)(?:['’]ll| (?:will|need to|agreed to|promised to|should))|will|need to|promised to)\s+/i;
const verbs=/^(?:(?:(?:i|we)(?:['’]ll| (?:will|need to|agreed to|promised to|should))|will|need to|promised to)\s+)?(?:send|email|e-mail|call|phone|text|visit|meet|schedule|prepare|quote|provide|deliver|book|arrange|return|draft|follow[ -]?up|check in|circle back)\b/i;
const follow=/^(?:follow[ -]?up|check in|circle back)\b/i;
const mail=/^(?:e-?mail\b|(?:draft|send|prepare)\b.*\be-?mail\b)/i;
function checkRecipient(person,label){
  const addresses=label.match(new RegExp(email.source,'ig'))||[];
  const candidate=label.replace(/^./,c=>c.toLowerCase()).match(/^(?:e-?mail(?: to)?|(?:send|prepare|draft) (?:an? )?(?:follow[ -]?up )?email to|send)\s+([A-Z][a-z]+)/)?.[1];
  if(addresses.some(a=>person.email&&a.toLowerCase()!==person.email.toLowerCase())||
    candidate&&!date(candidate)&&!date(candidate+' 20')&&candidate.toLowerCase()!==person.name.toLowerCase().split(' ')[0])
    throw Error('Check the email recipient. Only the selected contact can receive this package.');
}
// Resolve explicit generator-quote prerequisites conservatively. Neither an
// ambiguous choice nor a hypothetical/negated inspection starts a workflow.
function quoteModeFrom(raw,{clarification=false}={}){
  const text=String(raw||'').trim().replace(/[’]/g,"'");
  const uncertainty=/\b(?:if|whether|maybe|might|may|possibly|perhaps|unsure|not sure|don't know|do not know|could)\b|\?/i;
  if(!text)return null;
  const inspection=/\b(?:need(?:s|ed)?|requires?|must|have to|schedule|arrange|book|set up|setup)\b[^.!;]{0,80}\b(?:inspection|site visit|visit (?:the |a )?site|inspect (?:it|the generator|the unit|the equipment)|(?:appointment|visit)\s+(?:to|so (?:I|we) can)\s+(?:see|look at|check(?: out)?|examine|inspect|assess)\s+(?:the |his |their )?(?:generator|unit|equipment))\b|\b(?:site visit|inspection)\s+(?:is\s+)?(?:needed|required|necessary)\b/i;
  const noInspection=/\b(?:no (?:site visit|inspection) (?:is )?(?:needed|required|necessary)|(?:site visit|inspection) (?:is )?not (?:needed|required|necessary)|(?:do not|don't|does not|doesn't|no longer) (?:need|require)(?: to)?\b[^.!;]{0,35}\b(?:inspection|site visit|visit (?:the )?site|inspect)\b)/i;
  const specs=/\b(?:already (?:have|know)|(?:we|i) (?:have|know))\s+(?:(?:the|all|complete|required|necessary|generator|equipment)\s+)*(?:information|details|specifications|specs|model(?: number)?(?:\s*,\s*|\s+and\s+)serial(?: number)?)\b|\b(?:information|details|specifications|specs) (?:is |are )?available\b/i;
  let needs=false,available=false,unknown=false;
  for(const rawClause of text.split(/[;.!\n]+|\b(?:but|however)\b/i)){
    const clause=rawClause.trim();if(!clause)continue;
    const related=inspection.test(clause)||noInspection.test(clause)||specs.test(clause);
    if(related&&(uncertainty.test(clause)||/\bor\b/i.test(clause))){unknown=true;continue;}
    if(noInspection.test(clause)){available=true;continue;}
    const negated=/\b(?:not|never|no |don't|doesn't|cannot|can't|without)\b/i.test(clause);
    if(negated){if(inspection.test(clause)||specs.test(clause))unknown=true;continue;}
    if(inspection.test(clause)||(clarification&&/^(?:site visit|inspection|inspect it)$/i.test(clause)))needs=true;
    if(specs.test(clause)||(clarification&&/^(?:information available|have details|have specifications|have specs)$/i.test(clause)))available=true;
  }
  // Conflicting or unclear statements need a choice; never guess.
  return unknown||needs===available?null:needs?'inspection':'details';
}
// Parse the full card rather than splitting it at abbreviation punctuation.
function fullContact(text){
  const t=String(text).trim();
  const fields={};
  const labels=/\b(name|contact|company|organization|title|role|position|e-?mail|phone|mobile|tel|address|website|web)\s*:\s*/gi;
  const matches=[...t.matchAll(labels)];
  const aliases={contact:'name',organization:'company',title:'role',position:'role','e-mail':'email',mobile:'phone',tel:'phone',address:'site',web:'website'};
  for(let i=0;i<matches.length;i++){
    const m=matches[i],k=m[1].toLowerCase();const value=t.slice(m.index+m[0].length,matches[i+1]?.index??t.length).trim().replace(/[,;|]+$/,'').trim();
    if(value)fields[aliases[k]||k]=value;
  }
  const website=t.match(/\b(?:https?:\/\/|www\.)[^\s,;|]+/i)?.[0]||'';
  const fallback=contact(t.replace(labels,'').replace(website,''));
  const person={...fallback,...fields};
  // Email and phone are extracted from the raw card even when label formatting varies.
  person.email=t.match(email)?.[0]||'';
  if(!person.phone)person.phone=fallback.phone;
  if(website&&!person.website)person.website=website;
  return person;
}
// Only an explicit send-time phrase before the availability request sets email delivery.
function deliveryText(label){
  const at=label.search(/\b(?:ask(?:ing)?(?:\s+(?:him|her|them))?\s+(?:about|for|when)|(?:request(?:ing)?|confirm(?:ing)?)\s+(?:his |her |their |customer )?availability|(?:when|what days|what times)\s+(?:he|she|they|the customer|you)\b)/i);
  return at<0?label:label.slice(0,at);
}
function interpret(s,step,raw){
  const t=raw.trim();
  if(!t||t.length>1350)throw Error('Use between 1 and 1,350 characters.');
  if(step==='who'){
    const [first,...other]=t.split(/(?<=[.!])\s+|;\s+(?=we |i |it )/i);
    s.person=s.actionFirst?fullContact(t):contact(first);
    if(s.knownCompany){if(s.person.company&&s.person.company.toLowerCase()!==s.knownCompany.toLowerCase())throw Error('Check the selected company.');s.person.company=s.knownCompany;s.person.site=s.site;}
    if(!s.actionFirst&&other.length)interpret(s,'outcome',other.join(' '));
  }else if(step==='quote'){
    const mode=quoteModeFrom(t,{clarification:true});
    if(!mode)throw Error('Choose site visit or information available.');
    s.quoteMode=mode;
  }else if(step==='availability'){
    s.availability=/^(?:none|unknown|skip)$/i.test(t)?'':t;s.availabilityAnswered=true;
  }else if(step==='quoteDetails'){
    s.quoteDetails=t;
  }else if(step==='address'){
    if(t.match(email)?.[0]!==t)throw Error('Check the recipient address.');
    for(const a of s.tasks.filter(a=>a.mail))checkRecipient({...s.person,email:t},a.label);
    s.person.email=t;
  }else if(step==='when'||step==='follow'){
    const due=date(t,s.visitDate);
    if(step==='follow'&&/^no(?:ne| follow[ -]?up)?[.!]?$/i.test(t))s.follow='none';
    else if(!due)throw Error('Choose one date on or after '+(s.visitDate||anchor)+'.');
    else if(step==='when'){
      const task=composer.pendingTask(s);
      Object.assign(task,schedule(due,clock(t)??task.time,s.visitDate));
    }else {s.follow=due;s.followSlot=schedule(due,clock(t)??s.followSlot?.time,s.visitDate);}
  }else{
    if(step==='outcome')s.notes=t;
    if(s.composerVersion===2&&!s.destination){
      if(s.actionFirst){
        const choices=new Set();
        if(s.finalDocumentation){
          for(const clause of t.split(/[.!;\n]+/)){
            const context=clause.trim();
            if(/^(?:this (?:was|is) (?:a |my )?(?:work|employer|company|business) visit|(?:for|on behalf of) my employer)$/i.test(context))choices.add('Odoo');
            if(/^(?:this (?:was|is) (?:a |my )?personal (?:prospect |prospecting )?visit|personal prospecting)$/i.test(context))choices.add('James');
          }
        }
        for(const clause of t.split(/[.!;\n]+/)){
          if(/\b(?:not|never|don't|do not|without|maybe|perhaps|or)\b/i.test(clause))continue;
          if(!/\b(?:save|record|log|update|put|document)\b/i.test(clause))continue;
          if(/\b(?:employer CRM|Odoo|company CRM)\b/i.test(clause))choices.add('Odoo');
          if(/\b(?:personal prospect|My CRM|personal CRM)\b/i.test(clause))choices.add('James');
        }
        if(choices.size===1)s.destination=[...choices][0];
      }else{
        if(/\b(?:save|record|log|update|put)\b[^.!;]{0,55}\b(?:employer CRM|Odoo|company CRM)\b/i.test(t))s.destination='Odoo';
        else if(/\b(?:save|record|log|update|put)\b[^.!;]{0,55}\b(?:personal prospect|My CRM|personal CRM)\b/i.test(t))s.destination='James';
      }
    }
    if(s.flowVersion===2){
      const context=step==='outcome'?t:(s.notes||'')+' '+t;
      if(/\bgenerator\b/i.test(context)&&/\b(?:quote|pricing|price|estimate)\b/i.test(context)){
        s.quoteRequired=true;
        if(!s.quoteMode){const mode=quoteModeFrom(context);if(mode)s.quoteMode=mode;}
      }
      const slots=t.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(?:any time|anytime|(?:after|before|at)\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)/gi);
      if(slots?.length&&(slots.length>1||/\b(?:availability|available|after|before|any time|anytime)\b/i.test(t))){s.availability=slots.join('; ');s.availabilityAnswered=true;}
    }
    const narrative=s.flowVersion===2?t.replace(/\band (?:a|an|the) (follow[ -]?up|call|email|meeting)\b/gi,'; $1'):t;
    for(let part of narrative.split(/[;!\n]+|\.\s+|(?:,|\band\b|\bthen\b)\s*(?=(?:then )?(?:i['’]ll |i will |we will )?(?:send|email|call|follow[ -]?up|check in|visit|prepare|draft|meet|schedule|quote)\b)/i)){
      part=part.trim().replace(/^then /i,'').replace(/[.,]$/,'').trim();
      if(s.flowVersion===2&&/\b(?:asked for|requested|send|provide|email)\b[^.!;]{0,55}\b(?:brochure|catalogue|catalog)\b/i.test(part)){
        const due=date(part,s.visitDate),time=clock(part),existing=s.tasks.find(x=>x.requiresAttachment);
        const slot=due?schedule(due,time,s.visitDate):{due:'',time};
        if(!existing)s.tasks.push({label:'Send requested brochure by email',...slot,mail:true,requiresAttachment:true});
        else if(due&&!existing.due)Object.assign(existing,slot);
        continue;
      }
      if(/^(?:no (?:further )?(?:action|follow[ -]?up|next steps?)|nothing else|none)(?: needed)?$/i.test(part)){s.follow='none';s.none=true;continue;}
      if(/^(visit|call|meeting|email) (was|went|complete|completed|sent|done|finished)\b/i.test(part)||!verbs.test(part)||/\b(if|unless|maybe|might|not|never|or|possibly|instead)\b|\?/i.test(part))continue;
      const label=part.replace(prefix,'');
      if(mail.test(label))checkRecipient(s.person,label);
      if(s.flowVersion===2&&s.availability&&/\b(?:after|any time|available|availability)\b/i.test(part))continue;
      if(s.flowVersion===2&&/\bbrochure\b/i.test(label)&&s.tasks.some(x=>x.requiresAttachment))continue;
      if(s.flowVersion===2&&s.quoteRequired&&!mail.test(label)&&(
        /\b(?:prepare|send|provide|schedule|arrange|quote)\b/i.test(label)&&/\b(?:quote|pricing|inspection|site visit)\b/i.test(label)||
        s.quoteMode==='inspection'&&quoteModeFrom(part)==='inspection'))continue;
      const timing=s.visitDate&&s.quoteMode==='inspection'&&mail.test(label)?deliveryText(label):part;
      const due=date(timing,s.visitDate),time=clock(timing);
      if(s.visitDate&&hasDate(timing)&&!due)throw Error("Choose one date on or after "+s.visitDate+".");
      const slot=due?schedule(due,time,s.visitDate):{due:'',time};
      if(follow.test(label)){
        if(s.flowVersion===2&&/\b(?:via|by|through|over)\s+e-?mail\b/i.test(label)){
          if(!s.tasks.some(x=>x.mail&&x.due===due))s.tasks.push({label,...slot,mail:true});
          continue;
        }
        s.follow=due;s.followSlot=slot;s.followText=label;continue;
      }
      if(!s.tasks.some(x=>x.label.toLowerCase()===label.toLowerCase()))
        s.tasks.push({label,...slot,mail:mail.test(label)});
    }
    if(s.tasks.length>8||s.tasks.some(a=>a.label.length>230))throw Error('Use up to eight short commitments.');
    if(step==='next'&&!s.tasks.length&&!s.none&&!s.followText&&!s.quoteRequired)throw Error('Try “Email today”, “Call Friday” or “No action”.');
  }
}
function question(s){
  if(s.adjust!=null)return 'timing';
  if(!s.person?.name||!s.person.company)return 'who';
  if(!s.notes)return 'outcome';
  if(s.flowVersion===2&&s.quoteRequired&&!s.quoteMode)return 'quote';
  if(s.flowVersion===2&&s.quoteMode==='details'&&!s.quoteDetails&&!s.actionFirst)return 'quoteDetails';
  if(s.flowVersion===2&&s.quoteMode==='inspection'&&!s.availability&&!s.availabilityAnswered&&s.composerVersion!==2)return 'availability';
  if(!s.tasks.length&&!s.none&&!s.followText&&!s.quoteRequired)return 'next';
  if(composer.pendingTask(s))return 'when';
  if(!s.follow&&(s.flowVersion!==2||s.followText))return 'follow';
  if((s.tasks.some(a=>a.mail)||s.quoteMode==='inspection'&&(s.availability||s.composerVersion===2)||s.actionFirst&&s.quoteMode==='details')&&!s.person.email)return 'address';
  if(s.composerVersion===2){
    if(!s.destination&&(!s.actionFirst||s.refinedReview))return 'destination';
    if(s.editEmail&&composer.intent(s)&&!s.refinedReview)return 'composer';
    return 'review';
  }
  if(s.composerVersion&&composer.intent(s)){
    if(s.composer?.readyKey!==composer.key(s))return 'composer';
    if(!s.composer.delivery)return 'emailTiming';
  }
  if(!s.destination)return 'destination';
  return 'review';
}
function plan(s){
  const {name,company,email}=s.person;
  const pendingCRM=s.actionFirst&&s.destination==='Odoo'&&s.crmUnavailable;
  const list=pendingCRM?[{kind:'task',label:'Employer CRM handoff — pending connection',awaiting:'crm-handoff',notes:[s.person.role,s.notes].filter(Boolean).join(' · ')}]:s.actionFirst&&!s.destination?[]:[{kind:'visit',label:'Save visit · '+s.destination}];
  let composed=false;
  s.tasks.forEach((a,i)=>{
    const slot=a.timeZone?schedule(a.due,a.time):{due:a.due};
    if(a.mail)checkRecipient(s.person,a.label);
    if(a.mail){
      if(s.composerVersion){list.push(composer.mailFor(s,a));composed=true;return;}
      const mailDraft={to:email,subject:s.subjects?.[list.length]||'Following up — '+company,
      body:s.messages?.[list.length]||'Hi '+name.split(' ')[0]+',\n\nThank you for meeting with me today. '+(s.scheduled?'I appreciate the update and will follow through on what we discussed.':'It was a pleasure learning about '+company+'. Please let me know how I can help.')+
      (a.requiresAttachment&&s.attachment?'\n\nI’ve attached the reviewed brochure.':'')+
      (s.follow&&s.follow!=='none'?'\n\nI’ll check back on '+(s.followSlot?.time?display(s.followSlot):s.follow)+'.':'')+'\n\nMichael',attachment:s.attachment||null};
      if(s.flowVersion===2&&a.requiresAttachment&&!mailDraft.attachment)list.push({kind:'task',label:'Brochure email — attachment needed',...slot,emailDraft:mailDraft,awaiting:'attachment'});
      else if(s.flowVersion===2&&slot.due&&(slot.due!==anchor||slot.time))list.push({kind:'task',label:'Send follow-up email',...slot,emailDraft:mailDraft,awaiting:'scheduled-email'});
      else list.push({kind:'package',label:'Simulate sending email',...slot,...mailDraft});
    } else list.push({kind:'task',label:a.label,...slot});
  });
  if(s.flowVersion===2&&s.quoteMode==='inspection'){
    if((s.availability||s.composerVersion===2)&&!s.tasks.some(a=>a.mail)){
      if(s.composerVersion){list.push(composer.mailFor(s,composer.intent(s)));composed=true;}else{
      const i=list.length;
      list.push({kind:'package',label:'Simulate sending availability request',...schedule(anchor),to:email,
        subject:s.subjects?.[i]||'Site visit availability — '+company,
        body:s.messages?.[i]||'Hi '+name.split(' ')[0]+',\n\nCan we coordinate a generator inspection? Here are the availability options discussed: '+s.availability+'\n\nPlease confirm a suitable time. No appointment is confirmed yet.\n\nMichael',
        attachment:s.attachment||null});
      }
    }
    list.push({kind:'task',label:'Site inspection — awaiting customer confirmation',awaiting:'customer-confirmation',options:s.availability||(s.composerVersion===2?'Request customer availability':'Availability needs review')});
    list.push({kind:'task',label:'Generator quote — pending inspection information',awaiting:'inspection'});
  }
  if(s.flowVersion===2&&s.quoteMode==='details'){
    if(s.actionFirst&&!s.tasks.some(a=>a.mail)){list.push(composer.mailFor(s,composer.intent(s)));composed=true;}
    list.push({kind:'task',label:s.actionFirst?'Generator quote — pending validated specifications and pricing':'Prepare generator quote for review',awaiting:'quote-review',...(s.quoteDetails?{details:s.quoteDetails}:{})});
  }
  if(composed&&s.destination&&!pendingCRM){const i=list.findIndex(a=>a.kind==='package'||a.awaiting==='scheduled-email'||a.awaiting==='email-draft');if(i>=0){const action=list[i];list.splice(i+1,0,{kind:'emailActivity',label:'Log email activity in '+(s.destination==='Odoo'?'Employer CRM':'My CRM'),mailStatus:action.kind==='package'?(action.to?.toLowerCase()===require('../microsoft/compose.js').personalMailbox?'provider-confirmation-required':'simulated-send'):action.awaiting==='email-draft'?'pending-draft':'scheduled-draft',recipient:action.to??action.emailDraft?.to??'',subject:action.subject??action.emailDraft?.subject??'',due:action.due,time:action.time,timeZone:action.timeZone,dueAt:action.dueAt});}}
  if(s.follow&&s.follow!=='none')list.push({kind:'task',label:s.followText||'Follow up with '+name,...(s.followSlot||{due:s.follow})});
  if(s.finalDocumentation&&s.destination==='Odoo'){
    const commitments=list.filter(a=>a.kind==='task'&&a.awaiting!=='crm-handoff').map(a=>({
      type:({'customer-confirmation':'customer-response','inspection':'inspection','quote-review':'quote','scheduled-email':'scheduled-email','email-draft':'email-awaiting-action','attachment':'attachment-needed'})[a.awaiting]||'follow-up',
      status:'pending',...(a.due?{due:a.due}:{}),...(a.dueAt?{dueAt:a.dueAt}:{})
    }));
    list.push({kind:'personalActivity',label:'Save permitted activity and commitments · James CRM',commitments});
  }
  return list;
}
module.exports={date,interpret,question,plan,contact,quoteModeFrom,deliveryText};
