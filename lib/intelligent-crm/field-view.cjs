'use strict';
const {css,brand,landscape,icon,waves}=require('./presentation.cjs');
const {question,plan}=require('./field-dialog.cjs');
const composer=require('./composer.cjs');
const {filesOf}=require('./email-files.cjs');
const {esc}=require('./presentation.cjs');
const {anchor,display,plus,selection}=require('./field-schedule.cjs');
function picker(s,item,required=false){
  const f=s.picker||selection(item||{});
  const options=(name,choices)=>choices.map(x=>`<option value="${x}" ${f[name]===x?'selected':''}>${x||'Any time'}</option>`).join('');
  return `<div class="timing">
    <label>Date<input name="day" type="date" min="${s.visitDate||anchor}" value="${esc(f.day)}"></label>
    <div>Time ${required?'· required':'· optional'}<div class="clock">
      <select name="clock" aria-label="Hour">${options('clock',['',...Array.from({length:12},(_,i)=>String(i+1))])}</select>
      <select name="minute" aria-label="Minute">${options('minute',Array.from({length:60},(_,i)=>String(i).padStart(2,'0')))}</select>
      <select name="period" aria-label="AM or PM">${options('period',['AM','PM'])}</select></div></div></div>
    <label class="muted" for="spoken">Or enter a date in words · Pacific time</label>`;
}
function bind(){
  const form=document.querySelector('#field'),box=form.elements.text,status=document.querySelector('output');
  let pending=Promise.resolve(),failed=false,timer;
  function report(msg){status.textContent=msg;}
  const compose=form.elements.composeBody;
  function save(){
    const text=box?.value||'';
    const selection=Object.fromEntries([...new FormData(form)].filter(([name])=>['day','clock','minute','period'].includes(name)));
    const fields=compose?Object.fromEntries([...new FormData(form)].filter(([name])=>name.startsWith('compose'))):{text,...selection};
    pending=pending.then(async()=>{
      if(failed)return;
      report('Saving…');
      const r=await fetch(form.action,{method:'POST',keepalive:!compose||JSON.stringify(fields).length<50000,body:new URLSearchParams({cmd:compose?'compose:draft':'draft',...fields,rev:form.elements.rev.value})});
      if(!r.ok||(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='text/plain')throw Error();
      const revision=(await r.text()).trim();
      if(!/^[a-f0-9-]{36}$/i.test(revision))throw Error();
      form.elements.rev.value=revision;
      report('Draft saved');
    }).catch(()=>{failed=true;report('Couldn’t save. Keep your text and reload to check the latest visit.');});
  }
  if(box){
    box.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{timer=null;save();},180);};
    if(form.elements.day){
      const {day,clock,minute,period}=form.elements;
      const example=box.placeholder;
      const refresh=()=>{
        minute.disabled=period.disabled=!clock.value;
        box.placeholder=day.value||clock.value?'':example;
      };
      refresh();
      const mark=box.oninput;
      for(const el of [day,clock,minute,period])el.oninput=()=>{box.value='';refresh();mark();};
      for(const btn of form.querySelectorAll('[data-day]'))btn.onclick=()=>{day.value=btn.dataset.day;day.oninput();};
      box.oninput=()=>{
        if(box.value.trim()){
          day.value='';clock.value='';minute.value='00';period.value='AM';refresh();
        }
        mark();
      };
    }
    window.onpagehide=()=>{if(timer){clearTimeout(timer);save();}};
  }
  if(compose){
    const mark=()=>{clearTimeout(timer);timer=setTimeout(()=>{timer=null;save();},180);};
    for(const name of ['composeTo','composeSubject','composeBody'])form.elements[name].oninput=mark;
    const file=document.querySelector('#composeFile'),remove=form.elements.composeRemove,preview=document.querySelector('#attachmentPreview');
    const fileList=form.elements.composeFiles;
    if(fileList&&file){
      const show=()=>{const list=JSON.parse(fileList.value);preview.textContent=list.length?list.map(f=>f.name).join('\n'):'No attachments';};
      file.onchange=()=>{
        const selected=[...file.files];if(!selected.length)return;
        pending=pending.then(async()=>{
          const list=JSON.parse(fileList.value);
          for(const f of selected){
            if(!/\.(txt|pdf|docx|xlsx|pptx|png|jpe?g)$/i.test(f.name)||!f.size||f.size>750000)throw Error('Unsupported file');
            const bytes=new Uint8Array(await f.arrayBuffer());
            let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
            const i=list.findIndex(x=>x.name===f.name),record={name:f.name,base64:btoa(binary)};
            if(i>=0)list[i]=record;else list.push(record);
          }
          if(list.length>4||list.reduce((n,x)=>n+x.base64.length,0)>1000008)throw Error('Attachments too large');
          fileList.value=JSON.stringify(list);show();mark();
        }).catch(()=>{report('Choose up to four supported files totaling 750 KB. Existing attachments were kept.');});
      };
      const clear=document.querySelector('#clearFiles');if(clear)clear.onclick=()=>{fileList.value='[]';file.value='';show();mark();};
    }else if(file)file.onchange=async()=>{
      const selected=file.files[0];if(!selected)return;
      if(!/\.txt$/i.test(selected.name)||!selected.size||selected.size>16000){report('Use a nonempty text file up to 16 KB.');return;}
      pending=pending.then(async()=>{const content=await selected.text();
        form.elements.composeAttachment.value=content;form.elements.composeFilename.value=selected.name;
        if(remove)remove.checked=false;preview.textContent=selected.name+'\n'+content;mark();
      }).catch(()=>{failed=true;report('Could not read the attachment. Reload the saved draft.');});
    };
    if(remove)remove.onchange=()=>{if(remove.checked){form.elements.composeAttachment.value='';form.elements.composeFilename.value='';preview.textContent='No attachment';}mark();};
    window.onpagehide=()=>{if(timer){clearTimeout(timer);save();}};
  }
  form.onsubmit=async e=>{
    e.preventDefault();clearTimeout(timer);timer=null;
    const button=e.submitter;
    if(!button||button.disabled)return;
    button.disabled=true;
    await pending;
    if(failed){button.disabled=false;return;}
    const h=document.createElement('input');h.type='hidden';h.name='cmd';h.value=button.value;
    form.append(h);form.submit();
  };
  const card=document.querySelector('#photo');
  if(card)card.onchange=async()=>{
    try{
      const file=card.files[0];if(!file)return;
      if(file.size>12000000)throw Error();
      const image=await createImageBitmap(file);
      const canvas=document.createElement('canvas'),scale=Math.min(1,1500/Math.max(image.width,image.height));
      canvas.width=image.width*scale;canvas.height=image.height*scale;
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      form.elements.image.value=canvas.toDataURL('image/jpeg',.84).split(',')[1];
      report('Reading card…');form.requestSubmit(document.querySelector('#scan'));
    }catch{report('Try a smaller JPEG or type the details.');}
  };
  const lock=document.querySelector('[value=authorize]')||form.querySelector('[value=lock]')||document.querySelector('[value=lock]');
  if(lock)form.oninput=()=>{lock.disabled=true;for(const b of form.querySelectorAll('[value="authorize:wait"]'))b.disabled=true;for(const button of form.querySelectorAll('[value^="timing:"]'))button.disabled=true;report('Save edits before authorizing.');};
  const file=document.querySelector('#file');
  if(file)file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    const submit=document.querySelector('#edit');submit.disabled=true;
    if(f.size>16000||!f.size){report('Select a text file up to 16 KB.');return;}
    form.elements.attachment.value=await f.text();form.elements.filename.value=f.name;
    submit.disabled=false;report('Save edits to update your review.');
  };
}
const finish=require('./visit-summary.cjs');
function render({s,rows,nonce,warning,match,reviewHash,waitHash,pendingEmail,done,entryPath}){
  const step=question(s),p=s.person||{},items=s.person?plan(s):[];
  const labels=['Contact','Visit','Next steps','Timing','Review'];
  const page=({who:1,outcome:2,next:3,when:4,follow:4,timing:4,address:4,destination:4,quote:3,quoteDetails:3,availability:4,composer:3,emailTiming:4,review:5})[step];
  const hidden=(k,v)=>`<input type="hidden" name="${k}" value="${esc(v)}">`;
  const btn=(cmd,title,cls='gold',attrs='')=>`<button form="field" class="${cls}" name="cmd" value="${cmd}" ${attrs}>${title}</button>`;
  const line=x=>'<p>'+esc(x)+'</p>';
  const names=[p.name,p.role,p.company].filter(Boolean).join(' · ');
  const detail=[p.email,p.phone,p.site||s.site,p.website].filter(Boolean).join(' · ');
  const intro=names?line(names)+(detail?line(detail):''):'';
  const simple=s.composerVersion===2;
  const liveSelf=require('./live-visit-outlook.cjs').self({to:p.email});
  const review=intro+line(s.notes||'')+items.slice(1).map((x,i)=>line(x.label+(x.due?' · '+display(x):'')+(x.options?' · '+x.options:'')+(x.details?' · '+x.details:''))+(s.locked||s.composerVersion||x.awaiting&&x.awaiting!=='scheduled-email'||i>=s.tasks.length&&!(s.follow&&s.follow!=='none'&&i===items.length-2)?'':btn('timing:'+(i+1),'Edit timing','later compact'))).join('');
  const email=a=>line('To '+(a.recipientName?a.recipientName+' · ':'')+a.to)+(a.sender?line('From '+a.sender.name+' · '+a.sender.email+' · '+a.sender.label):'')+line(a.delivery==='now'?'Send now · simulated':display(a))+line(a.subject)+line(a.body)+(a.attachment?'<strong>'+esc(a.attachment.name)+'</strong>'+line(a.attachment.content):line('No attachment'));
  let closing=false,autoConfirm=false;
  let title,body='',right='',left='',tip=s.history&&step==='outcome'?'Last visit · '+s.history:'';
  if(!s.locked){
    left=s.turns.length?btn('back','Back','secondary',step==='composer'?'formnovalidate':''):s.refinedReview?btn('exit','Back','secondary','formnovalidate'):'<a class="secondary" href="/">Daily Briefing</a>';
    if(step==='destination'){
      if(s.finalDocumentation){
        title='Was this a work visit?';body=line([p.company,p.name].filter(Boolean).join(' · '))+
          btn('Odoo','Work visit','choice')+btn('James','Personal prospecting','choice');
        tip='I’ll document this in the appropriate records.';
      }else if(s.refinedReview){
        title='Where should this visit be saved?';body=line([p.company,p.name].filter(Boolean).join(' · '))+
          btn('Odoo','Employer CRM','choice')+btn('James','My CRM','choice');
        tip='Choose the appropriate record. Nothing is written until final approval.';
      }else{
        title='Where does this visit belong?';body=intro+btn('James','James · Personal prospect','choice')+btn('Odoo','Odoo · Employer record','choice');
        tip='Choose one destination. Employer records stay in Odoo. Nothing is written until you approve.';
      }
    }else if(step==='composer'){
      const d=composer.draft(s),blocks=d.body.split(/\n{2,}/).filter(x=>x.trim()),needed=composer.intent(s)?.requiresAttachment;
      title=simple?'Edit email':'Review your email';
      body=(d.notice?'<p role="status" class="validation">'+esc(d.notice)+'</p>':'')+
        (d.needsPersonalization?line('Add the specific purpose of this email before continuing.'):'')+
        '<div class="mailfields"><label>To · '+esc(p.name)+'<input name="composeTo" aria-label="Recipient email" type="email" maxlength="254" value="'+esc(d.to)+'"></label>'+
        '<p class="muted">Contact address · fictional QA, not live verified</p>'+
        '<p class="muted">From '+esc(s.sender.name)+' · '+esc(s.sender.email)+' (fictional)</p>'+
        '<label>Subject<input name="composeSubject" aria-label="Email subject" maxlength="180" value="'+esc(d.subject)+'"></label>'+
        '<label>Message<textarea name="composeBody" aria-label="Email message" maxlength="6000" rows="10">'+esc(d.body)+'</textarea></label></div>'+
        '<section class="attachment"><strong>Attachment</strong><pre id="attachmentPreview">'+esc(d.attachment?d.attachment.name+'\n'+d.attachment.content:needed?'Required brochure missing · attach an approved fictional file':'No attachment')+'</pre>'+
        '<label>Attach or replace text file<input type="file" id="composeFile" accept=".txt"></label>'+
        hidden('composeAttachment','')+hidden('composeFilename','')+'<label><input name="composeRemove" type="checkbox" value="1"> Remove attachment</label></section>'+
        '<label>Tell James what to change<textarea name="instruction" aria-label="Email revision instruction" maxlength="500" rows="2" placeholder="Add that we discussed our maintenance program"></textarea></label>'+
        '<label class="muted">Paragraph (for specific wording edits)<select name="paragraph"><option value="">Choose if needed</option>'+blocks.map((b,i)=>'<option value="'+(i+1)+'">'+(i+1)+' · '+esc(b.slice(0,45))+'</option>').join('')+'</select></label>'+
        btn('compose:refine','Revise email','choice','formnovalidate')+btn('compose:pause','Save for later','later','formnovalidate');
      right=btn('compose:next',simple?'Done':'Next');tip='Review and personalize the draft. Nothing is sent here.';
    }else if(step==='emailTiming'){
      title='When would you like me to send this?';
      body=btn('email:now','Send Now','choice')+'<details open class="attachment"><summary>Schedule for Later</summary>'+picker(s,s.composer?.delivery||composer.intent(s),true)+
      '<textarea id="spoken" name="text" aria-label="Delivery timing" rows="2" placeholder="Tomorrow at 9 a.m.">'+esc(s.draft||'')+'</textarea>'+btn('email:schedule','Schedule for Later','gold')+'</details>'+
      btn('pause','Save for later','later');
      tip='Pacific time · This is a delivery task, not a customer appointment.';
    }else if(step==='review'&&simple){
      title='Review Visit';
      const mail=items.find(a=>a.kind==='package'||a.emailDraft),d=mail?.emailDraft||mail;
      const warningMail=d?composer.validate(s,composer.draft(s)):'';
      const next=items.filter(a=>a.kind==='task'&&!a.emailDraft);
      const destination=s.destination==='Odoo'?'Employer CRM':'My CRM';
      const pendingCRM=s.actionFirst&&s.destination==='Odoo'&&s.crmUnavailable;
      const subject=esc(d?.subject||'');
      body='<div class="review-grid'+(d?' with-email':'')+'"><section class="visit-review" aria-label="Visit summary"><h3>'+esc(p.company)+'</h3><p class="contact-line">'+esc([p.name,p.role].filter(Boolean).join(' · '))+'</p>'+
        ((p.site||s.site)?'<p class="visit-address">'+esc(p.site||s.site)+'</p>':'')+(s.actionFirst&&(p.phone||p.website)?'<p class="visit-address">'+esc([p.phone,p.website].filter(Boolean).join(' · '))+'</p>':'')+line(s.notes||'')+'</section>';
      if(d){
        const inline=s.refinedReview&&s.editEmail;
        body+='<section class="email-preview" aria-label="Email preview"><div class="mail-heading"><h3>Email ready for review</h3>'+
          (inline?'':btn('compose:edit','Edit Email','later compact'))+'</div>';
        if(inline){
          const draft=composer.draft(s),needed=composer.intent(s)?.requiresAttachment;
          body+=(draft.notice?'<p role="status" class="validation">'+esc(draft.notice)+'</p>':'')+
            (s.emailReviewVersion?'<p class="mail-to"><span>From:</span> '+esc(s.sender.name)+' &lt;'+esc(s.sender.email)+'&gt;'+(liveSelf?' (controlled self-test)':' (fictional)')+'</p>':'')+'<div class="inline-mail"><label>To · '+esc(p.name)+'<input name="composeTo" aria-label="Recipient email" type="email" maxlength="254" value="'+esc(draft.to)+'"></label>'+
            '<label>Subject<input name="composeSubject" aria-label="Email subject" maxlength="180" value="'+esc(draft.subject)+'"></label>'+
            '<label>Message<textarea name="composeBody" aria-label="Email message" maxlength="6000" rows="8">'+esc(draft.body)+'</textarea></label></div>'+
            (s.emailReviewVersion?'<details class="records"><summary>Attachments</summary><pre id="attachmentPreview">'+esc(filesOf(draft).map(f=>f.name).join('\n')||'No attachments')+'</pre><label>Add or replace documents<input type="file" id="composeFile" multiple accept=".txt,.pdf,.docx,.xlsx,.pptx,.png,.jpg,.jpeg"></label>'+hidden('composeFiles',JSON.stringify(filesOf(draft).map(({name,base64})=>({name,base64}))))+'<button type="button" id="clearFiles" class="later">Remove all attachments</button></details>':'<details class="records"'+(needed&&!draft.attachment?' open':'')+'><summary>'+esc(draft.attachment?draft.attachment.name:needed?'Required attachment missing':'Add attachment')+'</summary>'+
            '<pre id="attachmentPreview">'+esc(draft.attachment?draft.attachment.name+'\n'+draft.attachment.content:'No attachment')+'</pre>'+
            '<label>Attach or replace text file<input type="file" id="composeFile" accept=".txt"></label>'+
            hidden('composeAttachment','')+hidden('composeFilename','')+'<label><input name="composeRemove" type="checkbox" value="1"> Remove attachment</label></details>') +
            '<details class="records"><summary>Ask James to edit</summary><label>What should change?<textarea name="instruction" aria-label="Email revision instruction" maxlength="500" rows="2"></textarea></label>'+
            btn('compose:refine','Revise email','choice','formnovalidate')+'</details>';
        }else{
          body+=(s.emailReviewVersion?'<p class="mail-to"><span>From:</span> '+esc(d.sender.name)+' &lt;'+esc(d.sender.email)+'&gt;'+(liveSelf?' (controlled self-test)':' (fictional)')+'</p>':'')+'<p class="mail-to"><span>To:</span> '+esc(p.name)+' &lt;'+esc(d.to)+'&gt;</p>'+
            '<p class="mail-subject"><span>Subject:</span> '+subject+'</p><div class="mail-body">'+esc(d.body)+'</div>'+
            (mail.awaiting==='scheduled-email'?line('Scheduled for '+display(mail)):'')+
            (s.emailReviewVersion?'<p class="mail-to"><span>Attachments:</span> '+esc(filesOf(d).map(f=>f.name+' ('+f.size+' bytes)').join(', ')||'None')+'</p>'+filesOf(d).map((f,i)=>'<p><a href="'+entryPath+'/attachment/'+i+'">'+esc('Open '+f.name)+'</a></p>').join(''):d.attachment?'<details class="records"><summary>'+esc(d.attachment.name)+'</summary>'+line(d.attachment.content)+'</details>':'');
        }
        body+='</section>';
      }
      body+='<section class="review-actions" aria-label="Proposed actions"><h3>Next steps</h3><ul>'+
        (s.finalDocumentation&&s.destination==='Odoo'?'<li>James CRM — save permitted personal activity and commitments only</li>':'')+
        (pendingCRM?(s.finalDocumentation?'<li>Company CRM — connection unavailable, handoff stays pending</li>':'<li>Employer CRM unavailable — handoff stays pending</li>'):s.destination?'<li>Save visit'+(d?' and email activity':'')+' to '+(s.finalDocumentation?(s.destination==='Odoo'?'Company CRM':'James CRM'):destination)+'</li>':'')+
        (mail?.awaiting==='scheduled-email'?'<li>Schedule email delivery · '+esc(display(mail))+'</li>':'')+
        next.filter(a=>a.awaiting!=='crm-handoff').map(a=>'<li>'+esc(a.awaiting==='customer-confirmation'?'Site inspection — awaiting customer response':a.awaiting==='inspection'?'Generator quote — pending inspection':a.label+(a.due?' · '+display(a):''))+'</li>').join('')+'</ul></section></div>';
      if(s.actionFirst&&!s.destination&&!s.refinedReview)body+='<section class="review-actions crm-context" aria-label="CRM destination"><p>Which CRM should document this visit?</p><div class="crm-choices">'+btn('Odoo','Employer CRM','choice')+btn('James','My CRM · Personal prospect','choice')+'</div></section>';
      if(warningMail)body+='<p role="status" class="validation">'+esc(warningMail)+'</p>';
      if(match)body+=(s.emailReviewVersion&&d&&filesOf(d).length?'':hidden('match',JSON.stringify(match)))+hidden('reviewHash',reviewHash);if(waitHash)body+=hidden('waitHash',waitHash);
      body+='<details class="records"><summary>View details</summary>'+line(detail)+line(match?match.mode+' · '+(s.destination==='Odoo'?'Employer CRM (fictional)':'My CRM (fictional)'):s.destination?'Customer match requires review':'CRM destination not yet selected')+
        (d?line('From '+s.sender.name+' · '+s.sender.email):'')+
        (liveSelf&&mail?.kind==='package'&&!s.editEmail?line('Controlled self-test approval key: '+require('./live-visit-outlook.cjs').approvalKey('now:'+s.id+':'+items.indexOf(mail),mail)):'')+
        items.slice(1).map(a=>line(a.label+(a.due?' · '+display(a):'')+(a.options?' · '+a.options:''))).join('')+
        '</details>';
      left=s.refinedReview&&s.editEmail?btn('back','Back','secondary quiet','formnovalidate')+btn('compose:pause','Save Draft','secondary','formnovalidate'):btn('back','Back','secondary quiet')+btn('review:pause','Save Draft','secondary');
      if(s.refinedReview&&s.editEmail)right=btn('compose:next','Done editing','gold','formnovalidate');
      else if((match&&!warningMail)||waitHash){
        if(s.emailReviewVersion&&mail&&waitHash){
          body+=line(liveSelf?'Controlled self-email: Send Email Now authorizes actual Outlook submission to your own account. CRM updates remain fictional.':'Send now, or save the visit and keep the email waiting for your approval.');
          const requested=composer.intent(s);
          if(requested?.due)body+=line('If you wait: review reminder '+display(requested)+' · not an email send time.');
          right=btn('authorize:wait','Wait · Save Email Draft','secondary')+(match&&!warningMail?btn('authorize','Send Email Now'):'');
        }else right=btn('authorize',mail?.kind==='package'?'Approve &amp; Send':mail?.awaiting==='scheduled-email'?'Approve &amp; Schedule':'Approve &amp; Save');
      }
      tip='';
    }else if(step==='review'){
      title='Review your visit';body=review;
      if(match)body+=line(match.mode+' · '+(s.destination==='Odoo'?'Employer CRM (fictional)':'My CRM (fictional)'))+hidden('match',JSON.stringify(match))+hidden('reviewHash',reviewHash);
      items.forEach((a,i)=>{
        if(a.kind==='package'||a.emailDraft){const draft=a.emailDraft||a;
          if(s.composerVersion){body+='<details open><summary>'+esc(a.emailDraft?'Scheduled email draft (fictional)':'Email to send now (simulated)')+'</summary>'+email({...draft,due:a.due,time:a.time,timeZone:a.timeZone})+btn('compose:edit','Edit email or delivery time','choice')+'</details>';return;}
          body+=`<details open><summary>${a.emailDraft?'Future email draft':'Email to send (simulated)'} · ${esc(draft.to)}</summary><label>Subject<input name="subject${i}" value="${esc(draft.subject)}" aria-label="Email subject"></label><textarea name="message${i}" aria-label="Email message">${esc(draft.body)}</textarea>
          ${draft.attachment?line(draft.attachment.name)+line(draft.attachment.content)+'<label><input type="checkbox" name="remove"> Remove attachment</label>':''}
          <label>Attach text file<input type="file" id="file" accept=".txt"></label>${hidden('attachment','')}${hidden('filename','')}${btn('edit','Save edits','secondary','id="edit"')}</details>`;}
      });
      if(match)right=btn('authorize',items.some(a=>a.kind==='package')?'Save & Simulate Send':items.length>1?'Save & Schedule':'Save visit');
      tip='Only the displayed fictional actions will be authorized.';
    }else{
      title={timing:'Update the timing',who:s.scan?'Confirm the scanned details':'Who did you meet?',outcome:s.scheduled?'How did your visit with '+p.name+' go?':'What happened today?',next:'What’s next?',when:'When?',follow:'When should we follow up?',address:'What’s the email address?',quote:'Do we need a site visit or already have the generator information?',quoteDetails:'What generator information do we have?',availability:'What times can you offer?'}[step];
      if(step==='outcome')body=intro;
      if(step==='who'&&s.knownCompany)body=line(s.knownCompany+' · '+s.site);
      const timing=['timing','when','follow'].includes(step);
      if(timing){
        const item=step==='timing'?items[s.adjust]:step==='when'?composer.pendingTask(s):s.followSlot;
        if(item?.label)body+=line(item.label.charAt(0).toUpperCase()+item.label.slice(1));
        body+=picker(s,item);
      }
      if(step==='who'&&s.scan)body=line('Check each line for errors. Put the contact first, then company, title and email.');
      const hint={who:'Name, company, role and any contact details',outcome:'Describe the visit and anything you promised…',next:'Tell James what needs to happen',quote:'Or type or dictate your answer',quoteDetails:'Known details and anything still missing',availability:'Availability options, or unknown',when:'Today, Friday or a date',follow:'In one week, a date or none',address:'Recipient email'}[step];
      if(step==='quote')body+=btn('quote:inspection','Site visit needed','choice')+btn('quote:details','Generator information available','choice');
      body+=`<textarea id="spoken" name="text" aria-label="Visit answer" maxlength="1350" rows="${timing?1:step==='outcome'?6:step==='who'?4:2}" placeholder="${timing?'Example: Tomorrow at 9 a.m.'+(step==='follow'?' or none':''):hint}">${esc(s.draft||'')}</textarea>`;
      if(step==='who'&&!s.scan)body+=`<label class="choice">Scan business card<input type="file" id="photo" accept="image/*"></label>${hidden('image','')}<button id="scan" value="scan" hidden>Scan</button>`;
      body+=btn('pause','Save for later','later');
      right=btn(s.scan?'confirm':'next',s.scan?'Confirm details':'Next');
      if(timing)tip='Pacific time.';
    }
  }else{
    const lines=rows.flatMap((r,i)=>r.kind!=='personalActivity'&&finish.verified(r)&&(!r.payload.awaiting||r.payload.awaiting==='scheduled-email')?[finish.outcome(r,r.kind==='task'&&done(i))]:[]);
    const full=items.length===rows.length&&rows.every((r,i)=>finish.verified(r)&&r.kind===items[i].kind);
    const row=rows.find(r=>!finish.verified(r));
    let technical=finish.details(rows,esc);
    if(s.authorization&&s.finalDocumentation){
      closing=true;
      const relevant=(k)=>items.map((a,i)=>({a,r:rows[i]})).filter(x=>k.includes(x.a.kind));
      const state=entries=>entries.length&&entries.every(x=>finish.verified(x.r))?'Saved':entries.some(x=>x.r?.state==='failed')?'Failed':'Pending';
      const mail=items.map((a,i)=>({a,r:rows[i]})).find(x=>x.a.kind==='package'||x.a.emailDraft);
      const crm=relevant(['visit','emailActivity']);
      const personal=s.destination==='Odoo'?relevant(['personalActivity']):crm;
      const statuses=[{label:'James CRM',state:state(personal),detail:s.destination==='Odoo'?'Permitted activity and commitments only · fictional':'Fictional'}];
      if(s.destination==='Odoo')statuses.push({label:'Company CRM',state:s.crmUnavailable?'Pending':state(crm)==='Saved'?'Updated':state(crm),detail:s.crmUnavailable?'Connection unavailable · handoff pending':'Fictional'});
      if(mail){
        const mailState=pendingEmail?.status==='sent'||mail.r?.receipt?.mailDelivery==='provider-confirmed'?'Sent':pendingEmail?.status==='simulated'?'Simulated':pendingEmail?.status==='cancelled'?'Cancelled':['authorized','uncertain'].includes(pendingEmail?.status)?'Pending':finish.verified(mail.r)?mail.a.kind==='package'?'Simulated':'Draft':mail.r?.state==='failed'?'Failed':'Pending';
        statuses.push({label:'Customer email',state:mailState,detail:mailState==='Sent'?'Outlook Sent Items verified · Recipient delivery not confirmed':mailState==='Simulated'?'No email delivered':mailState==='Draft'?(pendingEmail?'Pending · No email delivered':'Scheduled task · no email delivered'):mailState==='Failed'?'No verified delivery':'Not yet verified'});
      }
      autoConfirm=!!(liveSelf&&!s.finished&&mail?.a.kind==='package'&&!finish.verified(mail.r));
      const task=items.map((a,i)=>({...a,i})).filter(a=>a.kind==='task'&&!a.awaiting&&!done(a.i)).sort((a,b)=>(a.due+(a.time||'')).localeCompare(b.due+(b.time||'')))[0];
      if(s.finished&&task)technical+=hidden('index',task.i)+btn('complete','I performed this · '+esc(task.label),'choice');
      const pending=items.flatMap((a,i)=>a.kind==='task'&&a.awaiting&&a.awaiting!=='scheduled-email'&&a.awaiting!=='email-draft'&&a.awaiting!=='crm-handoff'?[a.label+' · Pending']:a.kind==='task'&&!a.awaiting?[finish.verified(rows[i])?finish.outcome(rows[i],done(i)):a.label+' · Pending']:[]);
      title='Visit update';
      body='<p>'+esc(p.company)+'</p><ul class="outcomes" aria-live="polite">'+statuses.map(x=>'<li class="'+(['Saved','Updated','Simulated','Draft','Sent'].includes(x.state)?'':'pending')+'"><span class="check" aria-hidden="true">'+(['Saved','Updated','Simulated','Draft','Sent'].includes(x.state)?'✓':'')+'</span><span>'+esc(x.label+' — '+x.state+' · '+x.detail)+'</span></li>').join('')+
        pending.map(x=>'<li class="pending">'+esc(x)+'</li>').join('')+'</ul>'+(pendingEmail&& !['simulated','sent','cancelled'].includes(pendingEmail.status)?'<p><a href="/crm/email/'+esc(s.id)+'">Open pending email</a></p>':'')+'<details class="records"><summary>View details</summary>'+technical+'</details>';
      left=s.finished?btn('new','Start New Visit','secondary'):'<a href="/" class="secondary">Daily Briefing</a>';
      right=s.finished?'<a href="/" class="gold">Daily Briefing</a>':btn('resume','Resume authorized actions');
    }else if(s.authorization){
      closing=true;
      const task=items.map((a,i)=>({...a,i})).filter(a=>a.kind==='task'&&!a.awaiting&&!done(a.i)).sort((a,b)=>(a.due+(a.time||'')).localeCompare(b.due+(b.time||'')))[0];
      if(s.finished&&task)technical+=hidden('index',task.i)+btn('complete','I performed this · '+esc(task.label),'choice');
      const savedVisit=rows.some(r=>r.kind==='visit'&&finish.verified(r));
      const deliveryPending=s.composerVersion&&items.some(a=>a.awaiting==='scheduled-email');
      const remaining=items.flatMap((a,i)=>finish.verified(rows[i])?(a.awaiting&&a.awaiting!=='scheduled-email'?[a.label+' · Pending']:[]):[a.label+' · '+(rows[i]?finish.pending(rows[i]):'Not yet executed')]);
      if(deliveryPending)remaining.push('Email delivery pending · No email delivered');
      title=full&&s.finished&&!deliveryPending&&!items.some(a=>a.awaiting&&a.awaiting!=='scheduled-email')?'All set, Michael.':'Visit update';
      body=finish.summary({company:p.company,savedVisit,success:full&&s.finished&&!deliveryPending&&!items.some(a=>a.awaiting&&a.awaiting!=='scheduled-email'),lines,remaining,details:technical,esc});
      left=btn('new','Start New Visit','secondary');
      right=s.finished?'<a href="/" class="gold">Daily Briefing</a>':btn('resume','Resume authorized actions');
    }else if(full){
      closing=true;
      const task=items.map((a,i)=>({...a,i})).filter(a=>a.kind==='task'&&!done(a.i)).sort((a,b)=>(a.due+(a.time||'')).localeCompare(b.due+(b.time||'')))[0];
      if(s.finished&&task)technical+=hidden('index',task.i)+btn('complete','I performed this · '+esc(task.label),'choice');
      title=s.finished?'All set, Michael.':'Ready to finish';
      body=finish.summary({company:p.company,success:s.finished,lines,details:technical,esc});
      right=s.finished?'<a href="/" class="gold">Daily Briefing</a>':btn('finish','Finish');
      if(s.finished)left=btn('new','Start New Visit','secondary');
    }else{
      const waiting=row?.state==='approval_pending';
      const a=row?.payload;
      title=!waiting?'One step needs attention':row.kind==='visit'?'Save this visit?':row.kind==='package'?'Approve this email?':'Schedule this action?';
      if(waiting){
        body=hidden('approval',row.revision)+(row.kind==='package'?email(a):row.kind==='visit'?intro+line(a.notes)+line(a.match.mode+' · '+a.destination):line(a.label)+line(display(a)+' · '+a.destination));
        right=btn('approve',{visit:'Approve visit',package:'Approve simulated send',task:'Approve schedule'}[row.kind]);
      }else{
        body=line(finish.pending(row));
        if(a?.label&&row.kind==='task')body+=line(a.label);
      }
      if(lines.length||!waiting)body+='<details class="records"><summary>View details</summary>'+technical+'</details>';
      left='<a class="secondary" href="/">Resume later</a>';
      tip=lines.join('. ')+(lines.length?'. ':'')+(waiting?finish.pending(row):'Your progress is saved.');
    }
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>James · Field visit</title><style nonce="${nonce}">${css}
  .progress{--done:${(page-1)*25}%}.card{min-width:0;overflow-wrap:anywhere}.card textarea{min-height:0;margin:.85em 0}
  .card h2{font-size:clamp(28px,3.1vw,50px);margin-bottom:.45em}.card p,.card .choice,details{margin:.68em 0}
  .card p{white-space:pre-wrap}.card .later,summary,output{color:var(--gold);cursor:pointer}summary,.later{padding:.55em 0}
  .card input[type=file]{font-size:.78em;width:auto;max-width:57%}.card input[type=checkbox]{width:auto}.tip,.facts{overflow-wrap:anywhere}
  .foot{flex-wrap:wrap}.foot button{min-width:0}.card .secondary{margin-top:.7em}.rail a{min-height:44px}
  .timing{display:flex;flex-wrap:wrap;gap:.8em;margin:.85em 0;color:var(--gold);font-size:.9em}
  .timing>label{flex:1 1 10em;min-width:0}.timing>div{flex:1 1 15em}.clock,.shortcuts{display:flex;gap:.35em;flex-wrap:wrap}
  .clock select,.timing input,.shortcuts button{min-width:0;min-height:44px;font:inherit;border-radius:.65em;border:1px solid #d6b575;background:#112e4d;color:#fff;padding:.45em}
  .clock select,.timing input{margin-top:.35em;font-size:16px}.clock select{flex:1}.clock select:first-child{flex:1.55}
  .clock select:disabled{opacity:.55}.shortcuts button{font-size:.85em;color:var(--gold);flex:1}
  .card input[name^="subject"]{box-sizing:border-box;width:100%;min-height:44px;background:#112e4d;color:white;border:1px solid #b69b63;border-radius:8px;padding:.6em;font:inherit}.card .compact{font-size:.86em;padding:0;min-height:36px;text-decoration:underline}
  .composer-page .stage{grid-template-columns:minmax(0,1fr)}.composer-page .suggest{display:none}.composer-page .card{max-width:100%;width:100%}
  .mailfields label,.card label{display:block}.mailfields input{margin:.3em 0 .7em}.mailfields textarea{width:100%;min-height:14rem;line-height:1.45}
  .mailfields+.attachment,.attachment{border:1px solid #c8ab68;border-radius:.7em;padding:.75em;margin:1em 0;overflow-wrap:anywhere}.attachment pre{font:inherit;white-space:pre-wrap;max-height:12em;overflow:auto;background:#08233e;padding:.6em;border-radius:.4em}
  .card select[name=paragraph]{display:block;width:100%;background:#112e4d;color:white;border:1px solid #d6b575;min-height:44px;border-radius:.5em;font:inherit;padding:.5em;margin:.25em 0}
  /* The simplified field journey uses one card, without the landing-page navigation. */
  .visit-active{height:60px;min-height:60px;padding:6px 20px;justify-content:flex-start;box-shadow:none;border-bottom:1px solid #b69b6355}
  .visit-active .james-signature{width:124px;height:38px}.visit-active .brand small{font-size:10px}
  .qa-banner{text-align:center;padding:5px 8px;background:#112f4b;color:#e4d2ad;font:600 12px/1.35 system-ui;border-bottom:1px solid #b69b6355}
  .active-shell{display:block;max-width:1200px}
  main.simple-flow{display:block;background:none;border:0;box-shadow:none;overflow:visible;min-height:0;margin:0 auto;padding:18px 24px;max-width:820px}
  .simple-flow .stage{display:block;width:100%;margin:0}
  .simple-flow .card{width:100%;min-height:0;max-width:none;margin:0;padding:22px 26px;background:linear-gradient(140deg,#0b2846,#041b32);border:1px solid #b69b63;border-radius:16px;box-shadow:0 10px 25px #0003;font:16px/1.45 system-ui,sans-serif}
  .simple-flow .card h2{font:normal clamp(28px,3vw,34px)/1.15 Georgia,serif;color:#ffe4ab;margin:0 0 14px;letter-spacing:-.015em;text-shadow:none}
  .simple-flow .card h3{font:600 17px/1.25 system-ui,sans-serif;color:#f0d79e;margin:0 0 6px;display:block}
  .simple-flow .card .records{margin:9px 0 0}
  .simple-flow .card .records summary{padding:0 2px;min-height:44px;border:0;display:list-item;margin:0;text-decoration:underline;text-underline-offset:3px}
  .simple-flow .card .foot{display:flex;width:100%;margin:12px 0 0;padding-top:12px;gap:10px;border-top:1px solid #b69b6340;justify-content:space-between;flex-wrap:wrap}
  .simple-flow .card .foot button,.simple-flow .card .foot a{min-height:44px;font-size:15px;padding:10px 16px;border-radius:8px;margin:0;min-width:0;white-space:normal}
  .simple-flow .card .foot .gold{margin-left:auto;min-width:160px}
  .simple-flow .card .foot .quiet{border:0;background:none;box-shadow:none;padding-inline:4px;color:#e4d2ad}
  .simple-flow .card output:empty{display:none}
  .simple-flow .card .visit-tip{margin:5px 0;color:#b9ccdf;font-size:14px}
  main.simple-review{max-width:1060px}
  .simple-review .review-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;margin:0}
  .simple-review .card section{margin:0;min-width:0}
  .simple-review .visit-review p{margin:4px 0 0;line-height:1.4}
  .simple-review .visit-review .contact-line{color:#edf3fa;font-weight:550}
  .simple-review .visit-address{color:#b9ccdf;font-size:14px}
  .simple-review .email-preview{padding:14px 16px;background:#051b30;border:0;border-radius:10px;margin:0}
  .simple-review .mail-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
  .simple-review .mail-heading h3{font-size:15px;color:#e4d2ad;margin:0}
  .simple-review .mail-heading .later{min-height:44px;width:auto;margin:0;padding:0 2px;font-size:14px;color:#e4d2ad}
  .simple-review .mail-to,.simple-review .mail-subject{font-size:15px;line-height:1.4;margin:3px 0;color:#edf3fa}
  .simple-review .mail-to span,.simple-review .mail-subject span{font-weight:600;color:#d5c19c;margin-right:4px}
  .simple-review .mail-subject{font-weight:550;padding-bottom:9px;border-bottom:1px solid #b69b633b}
  .simple-review .inline-mail label{font-weight:550;font-size:14px;color:#e4d2ad;margin-top:7px}
  .simple-review .inline-mail input,.simple-review .inline-mail textarea{display:block;width:100%;box-sizing:border-box;background:#112e4d;color:#fff;border:1px solid #b69b6380;border-radius:6px;padding:9px;margin:4px 0 9px;font:16px/1.45 system-ui}
  .simple-review .inline-mail textarea{min-height:9rem;resize:vertical}
  .simple-review .email-preview pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:10em;overflow:auto;font:inherit}
  .simple-review .mail-body{white-space:pre-wrap;line-height:1.48;color:#fff;margin-top:10px;font-size:16px;overflow-wrap:anywhere}
  .simple-review .review-actions ul{margin:3px 0 0;padding-left:19px;line-height:1.42}
  .simple-review .review-actions li{margin:4px 0}
  .simple-review .review-actions li::marker{color:#d2b77a}
  .simple-review .card .crm-context{margin-top:12px;padding-top:8px;border-top:1px solid #b69b6340}
  .simple-review .crm-context p{margin:0 0 6px}
  .simple-review .crm-choices{display:flex;gap:10px;flex-wrap:wrap}
  .simple-review .crm-choices .choice{width:auto;flex:1 1 180px;margin:0;min-height:44px;padding:8px 12px}
  @media(min-width:900px){.simple-review .review-grid.with-email{grid-template-columns:minmax(0,1fr) minmax(0,1.24fr);grid-template-areas:"visit email" "actions email";align-items:start;column-gap:24px;row-gap:12px}
    .simple-review .with-email .visit-review{grid-area:visit}.simple-review .with-email .email-preview{grid-area:email}.simple-review .with-email .review-actions{grid-area:actions;align-self:start}}
  @media(max-width:600px){main.simple-flow{padding:10px}.simple-flow .card{padding:16px}.simple-flow .card .foot .gold{min-width:0}.simple-flow .card .foot button,.simple-flow .card .foot a{padding:9px 12px}.simple-review .email-preview{padding:10px 12px}}
  ${finish.style}
  /* Completion inherits the same single-card shell; retain all verified/pending statuses. */
  main.simple-flow.closing{max-width:740px;padding:18px 24px;display:block}
  .simple-flow.closing .stage{display:block;width:100%}
  .simple-flow.closing .card{padding:22px 26px}
  .simple-flow.closing .outcomes{margin:12px 0;padding:8px 0}
  .simple-flow.closing .outcomes li{padding:5px 0}
  </style><body>${simple?'<header class="visit-active">'+brand()+'</header>':'<header>'+brand()+'<a href="/">'+icon('Calendar')+'Daily Briefing</a><a class="current" href="/crm">'+icon('Customers')+'Customers</a><a href="/crm">'+icon('Actions')+'Actions</a></header>'}
  ${simple?'<div class="qa-banner">Private fictional QA · '+(liveSelf?'Controlled self-email only · CRM writes simulated':'No external email or CRM writes')+'</div>':''}
  <div class="shell${simple?' active-shell':''}">${simple?'':'<nav class="rail"><a href="/crm" class="'+(s.scheduled?'current':'')+'">'+icon('Visit')+'Scheduled visit</a><a href="/crm" class="'+(s.scheduled?'':'current')+'">'+icon('Add')+'<span>New Contact<small>Quick Capture</small></span></a><a href="/crm">Known company · Example Power</a></nav>'}
  <main class="${simple?'simple-flow ':''}${closing?'closing':step==='composer'?'composer-page':simple&&step==='review'?'simple-review':''}">
  ${simple?'':'<h1>'+icon('Visit')+(s.scheduled?'Customer Visit':'Quick Capture')+'</h1><ol class="progress">'+labels.map((l,i)=>'<li class="'+(page===i+1?'here':page>i+1?'passed':'')+'"><span class="dot">'+(i+1)+'</span>'+l+'</li>').join('')+'</ol>'}
  <div class="stage"><article class="card">${simple?'':'<div class="kicker">'+(s.scheduled?'Dec 7 · 10:00 AM · Work':'Unscheduled visit')+'</div>'}
  <h2>${esc(title)}</h2>${warning?'<p role="alert" class="validation">'+esc(warning)+'</p>':''}
  <form id="field" method="post"${entryPath?' action="'+esc(entryPath)+'"':''}>${hidden('rev',s.rev)}${body}${autoConfirm?'<p class="visit-tip" data-confirm-status="'+esc(s.rev)+'" data-confirm-message aria-live="polite"></p>':''}${simple&&tip?'<p class="visit-tip">'+esc(tip)+'</p>':''}<output class="muted" aria-live="polite"></output></form>
  ${simple?'<footer class="foot">'+left+right+'</footer>':''}</article>
  ${simple?'':'<aside class="suggest">'+(tip?'<div class="tip">'+esc(tip)+'</div>':'')+(p.name?'<div class="facts">'+icon('Company')+'<span>'+esc(p.company)+'<small>'+esc(p.name)+'</small></span></div>':'')+'</aside>'}</div>
  ${simple?'':'<footer class="foot">'+left+right+'</footer>'}</main></div>${simple?'':'<div class="notice">Fictional QA · Dec 7, 2026 · No external delivery</div>'}
  <script nonce="${nonce}">${entryPath?'history.replaceState(null,"",'+JSON.stringify(entryPath)+');':''}(${bind.toString()})();${autoConfirm?require('./confirmation-poll.cjs').script():''}</script></body></html>`;
}
module.exports={render};
