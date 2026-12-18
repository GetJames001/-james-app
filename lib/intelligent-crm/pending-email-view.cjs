'use strict';
const {css,brand,esc}=require('./presentation.cjs');
const {display}=require('./field-schedule.cjs');
const h=(k,v)=>'<input type="hidden" name="'+k+'" value="'+esc(v)+'">';
const btn=(cmd,label,primary=false)=>'<button name="cmd" value="'+cmd+'" class="'+(primary?'gold':'secondary')+'">'+label+'</button>';
function page(nonce,title,body,script='',liveSelf=false){
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James · '+esc(title)+'</title><style nonce="'+nonce+'">'+css+' body{background:#09233c;color:#f8f4eb} main{max-width:760px;margin:auto;padding:20px} .card{box-sizing:border-box;width:100%;min-width:0;max-width:none;padding:24px;overflow-wrap:anywhere} label{display:block;color:#e4d2ad;margin:10px 0} input,textarea{box-sizing:border-box;max-width:100%;width:100%;font:16px system-ui} textarea{min-height:160px} a{color:#f6d891} .actions{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0} .qa-banner{text-align:center;font-size:13px;padding:6px} .card button{min-height:44px} pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><body><header>'+brand()+'</header><div class="qa-banner">Private fictional QA · '+(liveSelf?'Controlled self-email only · CRM writes simulated':'No external email or CRM writes')+'</div><main><article class="card"><h2>'+esc(title)+'</h2>'+body+'<p><a href="/">Daily Briefing</a></p></article></main>'+(script?'<script nonce="'+nonce+'">'+script+'</script>':'')+'</body></html>';
}
function bindFiles(){
 const form=document.querySelector('#mail'),field=form.elements.files,input=document.querySelector('#files'),preview=document.querySelector('#fileList'),status=document.querySelector('output');
 let pending=Promise.resolve(),dirty=false,timer,failed=false,revision=0;
 const show=()=>{preview.textContent=JSON.parse(field.value).map(x=>x.name).join('\n')||'No attachments';};
 const sendButton=form.querySelector('[value=send]');
 const autosave=()=>{
  const version=revision,fields=Object.fromEntries(new FormData(form));delete fields.rev;delete fields.digest;
  pending=pending.then(async()=>{
   if(failed)return;
   const response=await fetch(location.pathname,{method:'POST',keepalive:JSON.stringify(fields).length<50000,body:new URLSearchParams({...fields,cmd:'autosave',rev:form.elements.rev.value})});
   if(!response.ok)throw Error();
   const saved=await response.json();form.elements.rev.value=saved.rev;form.elements.digest.value=saved.digest;
   for(const el of document.querySelectorAll('input[name=rev]'))el.value=saved.rev;
   for(const el of document.querySelectorAll('input[name=digest]'))el.value=saved.digest;
   if(version===revision){dirty=false;sendButton.disabled=false;status.textContent='Draft saved';}
  }).catch(()=>{failed=true;status.textContent='Could not save. Keep your edits and check the saved draft.';});
 };
 const change=()=>{revision++;dirty=true;sendButton.disabled=true;status.textContent='Saving…';clearTimeout(timer);timer=setTimeout(()=>{timer=null;autosave();},250);};
 window.onpagehide=()=>{if(timer){clearTimeout(timer);autosave();}};
 form.addEventListener('input',e=>{if(e.target!==input)change();});
 input.onchange=()=>{const selected=[...input.files];if(!selected.length)return;pending=pending.then(async()=>{
  const list=JSON.parse(field.value);
  for(const f of selected){
   if(!/\.(txt|pdf|docx|xlsx|pptx|png|jpe?g)$/i.test(f.name)||!f.size||f.size>750000)throw Error();
   const bytes=new Uint8Array(await f.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   const i=list.findIndex(x=>x.name===f.name),record={name:f.name,base64:btoa(binary)};if(i>=0)list[i]=record;else list.push(record);
  }
  if(list.length>4||list.reduce((n,x)=>n+x.base64.length,0)>1000008)throw Error();
  field.value=JSON.stringify(list);show();change();
 }).catch(()=>{status.textContent='Choose up to four supported files totaling 750 KB. Existing files kept.';});};
 document.querySelector('#clear').onclick=()=>{field.value='[]';show();change();};
 form.onsubmit=async e=>{e.preventDefault();const b=e.submitter;if(!b)return;clearTimeout(timer);timer=null;await pending;if(failed||b.value==='send'&&dirty)return;const cmd=document.createElement('input');cmd.type='hidden';cmd.name='cmd';cmd.value=b.value;form.append(cmd);form.submit();};
}
const attachmentSummary=d=>(d.envelope.attachments||[]).map(f=>f.name).join('\n')||'No attachments';
function render(d,digest,nonce,warning=''){
 const e=d.envelope,liveSelf=require('./live-visit-outlook.cjs').self(e);
 const info='<p>'+esc(d.company+' · '+d.contact)+'</p>'+(warning?'<p role="alert">'+esc(warning)+'</p>':'')+'<p>From: '+esc(e.sender.name+' <'+e.sender.email+'>'+(liveSelf?' (controlled self-test)':' (fictional)'))+'</p>';
 if(d.status!=='draft'){
  const result=d.status==='sent'?'Email sent · Outlook Sent Items verified; recipient receipt not confirmed':d.status==='simulated'?'Email send simulated · No email delivered':d.status==='cancelled'?'Email cancelled': 'Email confirmation pending · No verified delivery';
  const autoConfirm=liveSelf&&['authorized','uncertain'].includes(d.status);
  return page(nonce,'Customer email',info+'<p>'+esc(result)+'</p><p>To: '+esc(e.to)+'</p><p>Subject: '+esc(e.subject)+'</p><pre>'+esc(e.body)+'</pre>'+(!['simulated','sent','cancelled'].includes(d.status)?'<form method="post">'+h('rev',d.rev)+btn('reconcile','Check result',true)+'</form>':'')+(autoConfirm?'<p data-confirm-status="'+esc(d.rev)+'" data-confirm-message aria-live="polite"></p>':''),autoConfirm?require('./confirmation-poll.cjs').script():'',liveSelf);
 }
 return page(nonce,'Email awaiting action',info+'<form id="mail" method="post">'+h('rev',d.rev)+h('digest',digest)+h('files',JSON.stringify(e.attachments.map(({name,base64})=>({name,base64}))))+'<label>To<input name="to" type="email" value="'+esc(e.to)+'" maxlength="254"></label><label>Subject<input name="subject" value="'+esc(e.subject)+'" maxlength="180"></label><label>Message<textarea name="body" maxlength="6000">'+esc(e.body)+'</textarea></label><details><summary>Attachments</summary><pre id="fileList">'+esc(attachmentSummary(d))+'</pre>'+e.attachments.map((f,i)=>'<p><a href="/crm/email/'+esc(d.id)+'/attachment/'+i+'">'+esc('Open '+f.name)+'</a></p>').join('')+'<input id="files" type="file" multiple accept=".txt,.pdf,.docx,.xlsx,.pptx,.png,.jpg,.jpeg"><button id="clear" type="button" class="secondary">Remove all</button></details><label>Waiting for<input name="reason" value="'+esc(d.reason)+'" maxlength="400"></label>'+(e.requiresAttachment&&!e.attachments.length?'<p>Required attachment missing. Add it before sending.</p>':'')+(d.reminder?'<p>Review reminder: '+esc(display(d.reminder))+' · Not a send time</p>':'')+(liveSelf?'<p>Send Email Now authorizes actual Outlook submission to your own account.</p>':'')+(liveSelf?'<details><summary>View details</summary><p>'+esc(require('./live-visit-outlook.cjs').approvalKey('deferred:'+d.id,e))+'</p></details>':'')+'<output aria-live="polite"></output><div class="actions">'+btn('save','Save changes')+btn('send','Send Email Now',true)+'</div></form><form method="post">'+h('rev',d.rev)+btn('remind','Remind me tomorrow')+'</form><details><summary>Cancel email</summary><p>This cancels only the email, not the saved visit.</p><form method="post">'+h('rev',d.rev)+h('digest',digest)+btn('cancel','Confirm cancellation')+'</form></details>', '('+bindFiles.toString()+')();',liveSelf);
}
function debrief(drafts,nonce,message=''){
 const n=drafts.length;
 return page(nonce,'Daily Debrief', '<p>'+esc(n?'You have '+n+' customer email'+(n===1?'':'s')+' still awaiting action. '+drafts[0].contact+' — '+drafts[0].envelope.subject+'. Would you like to review '+(n===1?'it':'them')+' now?':'No customer emails awaiting action.')+'</p>'+(message?'<p role="status">'+esc(message)+'</p>':'')+'<ul>'+drafts.map(d=>'<li><a href="/crm/email/'+esc(d.id)+'">'+esc(d.contact+' · '+d.envelope.subject)+'</a></li>').join('')+'</ul>'+(n?'<form method="post"><label>Tell James<textarea name="text" maxlength="160" placeholder="Review them now, remind me tomorrow, or I’ll finish them later"></textarea></label><div class="actions">'+btn('respond','Continue',true)+btn('remind','Remind me tomorrow')+'</div></form>':''));
}
module.exports={render,debrief};
