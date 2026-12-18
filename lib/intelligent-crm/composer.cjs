'use strict';
const {createHash}=require('node:crypto');
const {readFiles,filesOf}=require('./email-files.cjs');
const {anchor,date,clock,schedule}=require('./field-schedule.cjs');
const senderFor=s=>{if(!s.sender?.name||!s.sender?.email)throw Error('SENDER_NOT_CONFIGURED');return s.sender;};
const intent=s=>s.tasks?.find(a=>a.mail)||(s.quoteMode==='inspection'&&(s.availability||s.composerVersion===2)?{label:'Coordinate generator inspection',inspection:true}:s.actionFirst&&s.quoteMode==='details'?{label:'Acknowledge generator quote request',quote:true}:null);
const pendingTask=s=>s.tasks.find(a=>!a.due&&!(s.composerVersion&&a.mail));
const key=s=>createHash('sha256').update(JSON.stringify([s.person,s.notes,intent(s)?.label,s.availability,s.quoteMode,s.followText,s.follow,s.followSlot])).digest('hex');
const contactKey=s=>JSON.stringify([s.person?.name?.trim().toLowerCase(),s.person?.company?.trim().toLowerCase()]);
const normalize=x=>String(x??'').replace(/\r\n/g,'\n');
const email=/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
function initial(s){
  const a=intent(s),name=s.person?.name?.split(' ')[0]||'there',company=s.person?.company||'your company';
  const notes=s.notes||'',label=a?.label||'';
  let subject='Follow-up — '+company,topic='',specific=true;
  if(s.composerVersion===2&&s.quoteMode==='inspection'){
    subject='Generator service — site visit';
    const times=(s.availability||'').trim().replace(/[.!]+$/,'');
    topic='It was great meeting you. Before I prepare pricing for generator service, I’d like to inspect the generator on-site. '+(times?'I’m available '+times+'. Let me know which time works best for you.':('What days and times work best for you for a site visit'+(s.visitDate&&/\b(?:availability|available)\s+next week\b/i.test(label)?' next week':'')+'?'));
  }else if(s.actionFirst&&s.quoteMode==='details'){
    subject='Generator service — quote request';
    topic='Thank you for discussing your generator service needs. I’ll review the equipment information and confirm the specifications and pricing before preparing a quote.';
  }else if(a?.inspection||s.quoteMode==='inspection'&&s.availability){
    subject='Generator inspection availability — '+company;
    topic='Thank you for discussing your generator service needs with me. Before preparing pricing, I would like to inspect the generator.\n\n'+
      'I can offer '+s.availability+'. Please let me know which option works for you. No appointment is confirmed yet.';
  }else if(a?.requiresAttachment){
    subject='Requested service brochure — '+company;
    topic='Thank you for meeting with me. I’m following up on the brochure you requested. Please let me know if you have questions or would like to discuss the service in more detail.';
  }else if(/\bmaintenance\b/i.test(notes+' '+label)){
    subject='Maintenance program follow-up — '+company;
    topic='Thank you for meeting with me to discuss maintenance. I’d be happy to continue the conversation about your maintenance needs and answer any questions.';
  }else if(/\bgenerator\b/i.test(notes+' '+label)){
    subject='Generator service follow-up — '+company;
    topic='Thank you for discussing your generator service needs. I’ll follow up on the information we discussed and would be happy to answer any questions.';
  }else if(/\b(?:quote|pricing|estimate)\b/i.test(notes+' '+label)){
    subject='Pricing follow-up — '+company;
    topic='Thank you for discussing your pricing needs. I’d be happy to clarify the requirements and coordinate the next steps.';
  }else{
    topic='Thank you for taking the time to meet with me at '+company+'. I would like to follow up on our conversation.';
    specific=false;
  }
  return {senderName:senderFor(s).name,contactKey:contactKey(s),...(s.actionFirst?{sourceKey:key(s),manual:false}:{}),to:s.person?.email||'',subject,body:'Hi '+name+',\n\n'+topic+'\n\n'+(s.composerVersion===2?'Thanks,\n':'')+senderFor(s).name,attachment:null,needsPersonalization:!specific,readyKey:'',delivery:null};
}
function draft(s){
  if(!s.composer)return initial(s);
  if(s.composer.contactKey===contactKey(s)){
    if(s.actionFirst&&s.composer.sourceKey!==key(s)){
      if(!s.composer.manual)return initial(s);
      return {...s.composer,readyKey:'',needsContextReview:true,notice:'Visit information changed. Review your edited email before authorizing.'};
    }
    return s.composer;
  }
  const previous=s.composerHistory?.find(d=>d.contactKey===contactKey(s));
  if(s.actionFirst&&previous&&previous.sourceKey!==key(s)){
    if(!previous.manual)return initial(s);
    return {...previous,readyKey:'',delivery:null,needsContextReview:true,notice:'Visit information changed. Review your edited email before authorizing.'};
  }
  return {...(previous||initial(s)),readyKey:'',delivery:null,notice:'Contact changed. Review the recipient and email for this contact.'};
}
function readDraft(s,p){
  const current=draft(s),d={...current};
  if(s.composer&&s.composer.contactKey!==contactKey(s)){
    s.composerHistory=[...(s.composerHistory||[]).filter(x=>x.contactKey!==s.composer.contactKey),s.composer];
  }
  if(p.has('composeTo')){d.to=normalize(p.get('composeTo')).trim();if(d.to.length>254)throw Error('Shorten the recipient address.');}
  if(p.has('composeSubject')){d.subject=normalize(p.get('composeSubject'));if(d.subject.length>180)throw Error('Shorten the subject.');}
  if(p.has('composeBody')){
    const body=normalize(p.get('composeBody'));
    if(body.length>6000)throw Error('Shorten the email to 6,000 characters.');
    if(body!==current.body)d.needsPersonalization=false;
    d.body=body;
  }
  if(s.emailReviewVersion&&p.has('composeFiles')){d.attachments=readFiles(p.get('composeFiles'));d.attachment=null;}
  else if(p.get('composeRemove'))d.attachment=null;
  else if(p.get('composeAttachment')||p.get('composeFilename')){
    const content=normalize(p.get('composeAttachment')),name=p.get('composeFilename')||'';
    if(!/^[\w .-]{1,96}\.txt$/i.test(name)||!content.trim()||content.length>16000||content.includes('\0'))throw Error('Choose a small text attachment.');
    d.attachment={name,content};
  }
  if(s.actionFirst&&['to','subject','body','attachment','attachments'].some(k=>JSON.stringify(d[k])!==JSON.stringify(current[k])))d.manual=true;
  d.readyKey='';delete d.notice;
  return d;
}
function validate(s,d,{editing=false,waiting=false}={}){
  if(s.actionFirst&&d.needsContextReview&&!editing)return 'Visit information changed. Review your edited email before authorizing.';
  if(!email.test(d.to)||/[\r\n]/.test(d.to))return 'Check the contact email address.';
  if(!d.subject.trim()||/[\r\n]/.test(d.subject))return 'Check the email subject.';
  if(!d.body.trim())return 'Enter the full email message.';
  if(d.needsPersonalization)return 'Add the purpose of this email before continuing.';
  if(!waiting&&intent(s)?.requiresAttachment&&!d.attachment&&!d.attachments?.length)return 'Attach the requested brochure or return to change the action.';
  return '';
}
function sentence(t){
  const x=t.trim().replace(/^[“"']|[”"']$/g,'').replace(/^that\s+/i,'');
  if(!x)return '';
  return x.charAt(0).toUpperCase()+x.slice(1)+(/[.!?]$/.test(x)?'':'.');
}
function add(body,addition,signature){
  const blocks=body.split('\n\n'),last=blocks.at(-1);
  if(signature&&last?.split('\n').at(-1)?.trim()===signature){blocks.splice(-1,0,addition);return blocks.join('\n\n');}
  return body+'\n\n'+addition;
}
function refine(d,raw,paragraph){
  const instruction=String(raw||'').trim();
  if(!instruction||instruction.length>500)return {...d,notice:'Tell James one change to make.'};
  let m=instruction.match(/^(?:add(?: that)?|mention(?: that)?)\s+(.+?)\s*$/i);
  if(m){
    let content=m[1].trim();
    const personal=content.match(/^a personal note about (?:the )?(.+)$/i);
    if(personal)content='I hope you enjoyed the '+personal[1].replace(/[.!]$/,'');
    const addition=sentence(content);
    if(!addition)return {...d,notice:'Tell James what to add.'};
    if(d.body.includes(addition))return {...d,notice:'That sentence is already in the draft.'};
    if(d.body.length+addition.length>5950)return {...d,notice:'Shorten the email before adding more.'};
    return {...d,body:add(d.body,addition,d.senderName),needsPersonalization:false,notice:'Requested text added. Review the change.'};
  }
  if(/\b(?:less formal|more casual|friendlier)\b/i.test(instruction)){
    const selected=instruction.match(/\bparagraph\s+(\d+)\b/i)?.[1]||paragraph;
    const blocks=d.body.split(/(\n{2,})/),indices=blocks.map((_,i)=>i).filter(i=>i%2===0&&blocks[i].trim());
    const i=indices[Number(selected)-1];
    if(i===undefined)return {...d,notice:'Choose the paragraph you want James to revise.'};
    const before=blocks[i];
    blocks[i]=before.replace(/\bI would like to\b/g,'I’d like to').replace(/\bI would be happy to\b/g,'I’d be happy to')
      .replace(/\bPlease let me know\b/g,'Let me know').replace(/\bI appreciate your time\b/g,'Thanks for your time')
      .replace(/\bThank you for\b/g,'Thanks for').replace(/\bI look forward to\b/g,'I’m looking forward to')
      .replace(/\bDo not hesitate to\b/g,'Feel free to');
    if(blocks[i]===before)return {...d,notice:'No safe wording change found. Edit that paragraph directly.'};
    return {...d,body:blocks.join(''),needsPersonalization:false,notice:'Only the selected paragraph was revised.'};
  }
  return {...d,notice:'I need a more specific edit. Try “Add that…” or choose a paragraph, or edit the message directly.'};
}
function timing(text,base=anchor){
  const due=date(text,base),time=clock(text);
  if(!due||!time)throw Error('Choose a date and a specific Pacific time for scheduled delivery.');
  return {mode:'later',...schedule(due,time,base)};
}
function now(base=anchor){return {mode:'now',...schedule(base,null,base)};}
function mailFor(s,a){
  if(s.emailReviewVersion){
    const d=draft(s),sender=senderFor(s),attachments=filesOf(d);
    const emailDraft={to:d.to,recipientName:s.person.name,sender,subject:d.subject,body:d.body,attachments,requiresAttachment:!!a?.requiresAttachment,delivery:s.emailMode==='wait'?'wait':'now'};
    // An expressed date is a reminder to review the pending draft, not a send instruction.
    const reminder=a?.due?{due:a.due,time:a.time||null,timeZone:a.timeZone||'America/Los_Angeles',dueAt:a.dueAt||null}:null;
    if(s.emailMode==='wait')return {kind:'task',label:'Email draft — awaiting action',emailDraft,awaiting:'email-draft',...(reminder?{reminder}:{})};
    return {kind:'package',label:require('../microsoft/compose.js').personalMailbox===emailDraft.to.toLowerCase()?'Send controlled Outlook self-email':'Simulate sending email',...emailDraft};
  }
  const d=draft(s),requested=s.composerVersion===2&&a?.due&&(a.due!==(s.visitDate||anchor)||a.time)?{mode:'later',...schedule(a.due,a.time||null)}:null,
    delivery=d.delivery||requested||now(s.visitDate),slot=schedule(delivery.due,delivery.time);
  const emailDraft={to:d.to,recipientName:s.person.name,sender:senderFor(s),subject:d.subject,body:d.body,attachment:d.attachment||null,delivery:delivery.mode};
  if(a?.requiresAttachment&&!d.attachment)return {kind:'task',label:'Brochure email — attachment needed',...slot,emailDraft,awaiting:'attachment'};
  if(delivery.mode==='later')return {kind:'task',label:'Send scheduled email',...slot,emailDraft,awaiting:'scheduled-email'};
  return {kind:'package',label:'Simulate sending email',...slot,...emailDraft};
}
module.exports={intent,pendingTask,key,draft,readDraft,validate,refine,timing,now,mailFor};
