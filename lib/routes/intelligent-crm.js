'use strict';
const {randomBytes}=require('node:crypto');
const {requireAuth,privateNoStore}=require('../auth.js');
let service=null;
const guard=()=>process.env.NODE_ENV==='test'&&process.env.JAMES_CRM_OFFLINE_FIXTURE==='1'&&!process.env.VERCEL&&!process.env.VERCEL_ENV;
function configureFixture(config){if(!guard()||service)throw Error('FIXTURE_ONLY');service=config;}
const enabled=req=>!!(service&&guard()&&/^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$/.test(req.headers?.host||''));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dialog=require('../intelligent-crm/field-dialog.cjs');
const {localDay}=require('../intelligent-crm/field-schedule.cjs');
const activeMail=service=>{const completed=new Set(service.store.all().filter(s=>s.finished).map(s=>s.id));return service.store.pending.all().filter(d=>completed.has(d.visitId)&&!['simulated','sent','cancelled'].includes(d.status));};
function injectBriefing(body,req,hosted,nonce){
 if(!hosted&&!enabled(req))return body;
 const service=hosted||globalFixture();
 const items=require('../intelligent-crm/commitment-attention.cjs').attention(service.store),list=items.map(x=>{
  const link=v=>'<a href="/crm/visit/'+esc(v.id)+'">'+esc(v.label)+'</a>';
  return '<li>'+link(x)+(x.members?.length>1?'<details><summary>'+x.members.length+' related visits</summary><ul>'+x.members.map((v,i)=>'<li><a href="/crm/visit/'+esc(v.id)+'">Visit '+(i+1)+' · '+esc(v.visitDate||'')+'</a><p>'+esc(v.notes||'')+'</p></li>').join('')+'</ul></details>':'')+'</li>';
 }).join('');
 const pending=activeMail(service);
 const target=hosted&&nonce?service.store.confirmationTarget?.():null;
 const auto=target?'<p data-confirm-status="'+esc(target.rev)+'" data-confirm-path="/crm/'+esc(target.kind)+'/'+esc(target.id)+'" data-confirm-message aria-live="polite"></p><script nonce="'+esc(nonce)+'">'+require('../intelligent-crm/confirmation-poll.cjs').script()+'</script>':'';
 const emails=pending.map(d=>'<li><a href="/crm/email/'+esc(d.id)+'">'+esc(d.contact+' · '+d.envelope.subject)+'</a> — '+esc(d.status==='draft'?d.reason:'Confirmation pending')+(d.reminder?' · Review reminder '+esc(d.reminder.due):'')+'</li>').join('');
 return body.replace('<h3>Your Daily Briefing</h3>','<h3>Your Daily Briefing</h3><section aria-label="My CRM"><a href="/crm">My CRM</a>'+(emails?'<h4>Emails Awaiting Action</h4><ul>'+emails+'</ul>':'')+(list?'<ul>'+list+'</ul>':'')+auto+'<p><a href="/crm/debrief">Daily Debrief</a></p></section>');
}
const globalFixture=()=>service;
async function handler(req,res,route,hosted){
 privateNoStore(res);
 if(!hosted&&!enabled(req))return res.status(404).json({ok:false,error:'NOT_FOUND'});
 if(!['GET','HEAD','POST'].includes(req.method))return res.status(405).end();
 if(!requireAuth(req,res,{csrf:req.method==='POST'}))return;
 // WebKit can emit Origin: null for a same-origin form under no-referrer.
 // Keep strict HTTPS Origin + session checks; allow referrer only within this origin.
 res.setHeader('Referrer-Policy','same-origin');
 const service=hosted||globalFixture();
 const {store,appointments=[],known=[]}=service;
 const nonce=randomBytes(18).toString('base64');
 res.setHeader('Content-Security-Policy',`default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
 const send=(code,body,type='text/html; charset=utf-8')=>{res.setHeader('Content-Type',type);return req.method==='HEAD'?res.status(code).end():res.status(code).send(body);};
 const redirect=location=>{res.setHeader('Location',location);return res.status(303).end();};
 const pathFor=id=>'/crm/visit/'+id;
 let p;
 if(req.method==='POST'){
  let body=req.body;
  if(body===undefined){const parts=[];let size=0;for await(const part of req){size+=part.length;if(size>3400000)return send(413,'Request too large');parts.push(part);}body=Buffer.concat(parts).toString();}
  if(typeof body!=='string'&& !Buffer.isBuffer(body))return send(400,'Invalid request');
  if(Buffer.byteLength(body)>3400000)return send(413,'Request too large');
  p=new URLSearchParams(body.toString());
 }
 if(route==='crm/email-test'){
  if(p)return send(405,'This preview cannot prepare or send live mail.');
  const {envelope,exact,fixedAttachment}=require('../intelligent-crm/controlled-email.cjs');
  const d=envelope(),{css,brand}=require('../intelligent-crm/presentation.cjs');
  return send(200,`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James · Controlled email review</title><style nonce="${nonce}">${css} body{background:#09233c;color:#f8f4eb} main{max-width:680px;margin:auto;padding:24px} a{color:#f6d891} pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><body><header>${brand()}</header><main><article class="card"><h2>Controlled email review</h2><p>Private QA · Live email disabled</p><p>From: ${esc(d.sender.email)}</p><p>To: ${esc(d.to)}</p><p>Subject: ${esc(d.subject)}</p><pre>${esc(d.body)}</pre><details><summary>Attachment: ${esc(d.attachments[0].name)}</summary><pre>${esc(fixedAttachment)}</pre></details><p>Awaiting separate approval and verification of James’s Outlook authorization. No email has been sent.</p><details><summary>View details</summary><p>Review digest: ${esc(exact())}</p></details><p><a href="/crm">My CRM</a></p></article></main></body></html>`);
 }
 const attachment=/^crm\/(email|visit)\/([a-f0-9-]{36})\/attachment\/([0-3])$/.exec(route);
 if(attachment){
  if(p)return send(405,'Unsupported method');
  let f;
  try{
   const visit=await store.load(attachment[2]);
   const files=attachment[1]==='email'?(visit.finished?store.pending.find(visit.id)?.envelope.attachments:[]):require('../intelligent-crm/email-files.cjs').filesOf(require('../intelligent-crm/composer.cjs').draft(visit));
   f=files?.[Number(attachment[3])];
  }catch{}
  if(!f)return send(404,'Attachment unavailable');
  res.setHeader('Content-Disposition','attachment; filename="'+f.name+'"');
  res.setHeader('X-Content-Type-Options','nosniff');
  return send(200,Buffer.from(f.base64,'base64'),f.contentType);
 }
 if(route==='crm/debrief'){
  const view=require('../intelligent-crm/pending-email-view.cjs');
  const drafts=activeMail(service);let message='';
  if(p){
   const cmd=p.get('cmd'),input=(p.get('text')||'').trim().toLowerCase();
   if(cmd==='remind'||cmd==='respond'&&/remind.*tomorrow/.test(input)){
    for(const d of drafts.filter(x=>x.status==='draft'))await store.pending.update(d.id,new URLSearchParams({cmd:'remind',rev:d.rev}));
    message='Review reminders saved for tomorrow. No email will be sent.';
   }else if(cmd==='respond'&&/review|show.*draft/.test(input)){message='Choose an email below to review it.';}
   else if(cmd==='respond'&&/later|finish.*later|not now/.test(input)){message='Your drafts will remain pending.';}
   else message='Choose review, remind me tomorrow, or finish later.';
  }
  return send(200,view.debrief(activeMail(service),nonce,message));
 }
 const emailID=/^crm\/email\/([a-f0-9-]{36})$/.exec(route)?.[1];
 if(emailID){
  const view=require('../intelligent-crm/pending-email-view.cjs');let d=store.pending.find(emailID);
  if(!d||!(await store.load(d.visitId)).finished)return send(404,'Email unavailable');
  if(p){try{const automatic=p.get('cmd')==='confirm-status';
   if(automatic){if(!['authorized','uncertain'].includes(d.status))return send(409,'Check latest saved email.');p.set('cmd','reconcile');}
   const updated=await store.pending.update(emailID,p);
   if(automatic)return send(200,JSON.stringify({rev:updated.rev,refresh:!['authorized','uncertain'].includes(updated.status)}),'application/json; charset=utf-8');
   if(p.get('cmd')==='autosave')return send(200,JSON.stringify({rev:updated.rev,digest:store.pending.digest(updated)}),'application/json; charset=utf-8');return redirect('/crm/email/'+emailID);}
   catch(e){d=store.pending.find(emailID);return send(409,view.render(d,store.pending.digest(d),nonce,'Check the latest saved email. No new send was authorized.'));}}
  return send(200,view.render(d,store.pending.digest(d),nonce));
 }
 if(route==='crm'){
  if(p){
   let context={};
   if(p.get('cmd')==='new'){}
   else if(p.get('cmd')==='scheduled'||p.get('cmd')==='known'){
    const selection=(p.get('cmd')==='scheduled'?appointments:known).find(x=>x.id===p.get('selection'));
    if(!selection)return send(404,'Selection unavailable');
    // Trusted fixture references; no client-supplied customer identity.
    if(p.get('cmd')==='scheduled'){
     if(!store.appointmentAvailable(selection.id))return send(404,'Selection unavailable');
     const pending=store.all().find(s=>s.scheduled&&s.appointmentId===selection.id&&!s.finished&&store.appointmentCurrent(s));
     if(pending)return redirect(pathFor(pending.id));
     if(store.all().some(s=>s.scheduled&&s.appointmentId===selection.id&&s.finished))return redirect('/crm');
     context={scheduled:true,appointmentId:selection.id};
    }else context={knownCompany:selection.company,site:selection.site};
   }else return send(400,'Invalid request');
   return redirect(pathFor((await store.create(context)).id));
  }
  const {css,brand}=require('../intelligent-crm/presentation.cjs');
  const option=(cmd,s,label)=>'<form method="post" action="/crm"><input type="hidden" name="selection" value="'+esc(s.id)+'"><button class="choice" name="cmd" value="'+cmd+'">'+esc(label)+'</button></form>';
  const drafts=store.all().filter(s=>!s.finished&&(s.person||s.draft?.trim()||s.locked));
  return send(200,`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James · My CRM</title><style nonce="${nonce}">${css} body{background:#09233c;color:#f8f4eb} main{max-width:680px;margin:auto;padding:24px} a{color:#f6d891} .choice{display:block;width:100%;margin:12px 0;text-align:left} .qa-banner{font-size:14px;text-align:center;padding:8px}</style><body><header>${brand()}</header><div class="qa-banner">Private fictional QA · No external email or CRM writes</div><main><article class="card"><h2>Who did you visit?</h2>${appointments.filter(a=>store.appointmentAvailable(a.id)&&!store.all().some(s=>s.appointmentId===a.id&&s.finished)).map(a=>option('scheduled',a,'Debrief my scheduled visit · '+a.person.company)).join('')}<form method="post" action="/crm"><button class="choice" name="cmd" value="new">New Contact or Drop-In</button></form>${known.map(a=>option('known',a,a.company)).join('')}${drafts.length>1?'<details><summary>Resume Draft ('+drafts.length+')</summary>'+drafts.map(s=>'<p><a href="'+pathFor(s.id)+'">'+(s.locked?'Resume authorized actions':'Resume Draft')+' · '+esc(s.person?.company||s.draft?.slice(0,70)||'Quick Capture')+'</a></p>').join('')+'</details>':drafts.map(s=>'<p><a href="'+pathFor(s.id)+'">'+(s.locked?'Resume authorized actions':'Resume Draft')+' · '+esc(s.person?.company||s.draft?.slice(0,70)||'Quick Capture')+'</a></p>').join('')}<p><a href="/">Daily Briefing</a></p></article></main></body></html>`);
 }
 const id=/^crm\/visit\/([a-f0-9-]{36})$/.exec(route)?.[1];
 if(!id)return send(404,'Visit unavailable');
 let s;
 try{s=await store.load(id);}catch{return send(404,'Visit unavailable');}
 if(!s.person&&!s.notes&&!s.locked&&s.visitDate!==localDay(service.now())){
  const old=JSON.stringify(s);s.occurredAt=new Date(service.now()).toISOString();s.visitDate=localDay(service.now());await store.save(s,old);
 }
 const show=async(s,warning='',code=200)=>{
  let match,reviewHash,waitHash;
  if(!s.locked&&dialog.question(s)==='review'&&!s.editEmail){
   try{match=await store.prepare(s);reviewHash=store.reviewHash(s,match);}catch(e){warning=/^Check /.test(e.message)?e.message:'Customer or action requires review. No action was authorized.';}
   if(s.emailReviewVersion&&require('../intelligent-crm/composer.cjs').intent(s)){
    try{const wait={...s,emailMode:'wait'};waitHash=store.reviewHash(wait,await store.prepare(wait));}catch{}
    if(waitHash&&require('../intelligent-crm/composer.cjs').validate(s,require('../intelligent-crm/composer.cjs').draft(s))==='Attach the requested brochure or return to change the action.')warning='';
   }
  }
  return send(code,require('../intelligent-crm/field-view.cjs').render({s,rows:await store.rows(s),nonce,warning,match,reviewHash,waitHash,pendingEmail:store.pending.find(s.id),done:i=>store.done(s,i),entryPath:pathFor(s.id)}));
 };
 if(!p)return show(s);
 try{
  if(p.get('cmd')==='new'&&s.finished&&p.get('rev')===s.rev)return redirect(pathFor((await store.create()).id));
  await require('../intelligent-crm/field.cjs').update(store,s,p);
  if(p.get('cmd')==='confirm-status'){
   const latest=await store.load(id),rows=await store.rows(latest);
   const refresh=!!latest.finished||rows.some(r=>r.kind==='package'&&r.state==='verified');
   return send(200,JSON.stringify({rev:latest.rev,refresh}),'application/json; charset=utf-8');
  }
  if(['draft','compose:draft'].includes(p.get('cmd')))return send(200,s.rev,'text/plain; charset=utf-8');
  return redirect(p.get('cmd')==='exit'?'/crm':['pause','compose:pause','review:pause'].includes(p.get('cmd'))?'/':pathFor(id));
 }catch(e){
  const latest=await store.load(id);
  if(e.message==='STALE'||latest.rev!==p.get('rev'))return show(latest,'This visit changed. Check the latest saved version.',409);
  if(p.has('text'))latest.draft=p.get('text').slice(0,1350);
  return show(latest,/^(Use |Choose |Include |Check |Try |Shorten |Combine |Local |Verification |Save edits )/.test(e.message)?e.message:'Unable to verify. Check the saved visit before continuing.',422);
 }
}
module.exports={configureFixture,enabled,injectBriefing,handler};
