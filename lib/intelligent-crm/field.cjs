'use strict';
const {randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const {question,interpret,plan}=require('./field-dialog.cjs');
const composer=require('./composer.cjs');
const {actionLabel,selection,fields,combine,display,date,clock,schedule}=require('./field-schedule.cjs');
const {esc}=require('./presentation.cjs');
// Codespaces already carries a pinned local English model. Never fetch language data.
async function localScan(buf){
  const fs=require('node:fs'),path=require('node:path');
  const {langPath}=require('@tesseract.js-data/eng');
  fs.accessSync(path.join(langPath,'eng.traineddata.gz'),fs.constants.R_OK);
  const worker=await require('tesseract.js').createWorker('eng',1,{langPath,cacheMethod:'none',gzip:true});
  try{
    await worker.setParameters({tessedit_pageseg_mode:'6'});
    const result=await worker.recognize(buf);
    if(!result.data.text.trim())throw Error('Empty card');
    return result.data.text.trim().slice(0,1350);
  }finally{await worker.terminate();}
}
function scan(jpeg){
  const buf=Buffer.from(jpeg,'base64');
  if(buf.length>1500000||buf.readUInt16BE(0)!==0xffd8)throw Error('Use a smaller card photo.');
  return new Promise((resolve,reject)=>{
    const proc=execFile('tesseract',['stdin','stdout','-l','eng','--psm','6'],
      {timeout:12000,maxBuffer:16384,env:{PATH:process.env.PATH,OMP_THREAD_LIMIT:'1'}},(err,text)=>{
        const unavailable=()=>reject(Error('Local scan unavailable. Type the contact or use keyboard dictation.'));
        if(err?.code==='ENOENT')return localScan(buf).then(resolve,unavailable);
        if(err||!text.trim())unavailable();
        else resolve(text.trim().slice(0,1350));
      });
    proc.stdin.on('error',()=>{});proc.stdin.end(buf);
  });
}
const editable=['person','tasks','notes','follow','followSlot','followText','none','destination','quoteMode','quoteRequired','availability','availabilityAnswered','quoteDetails'];
const normalized=x=>String(x||'').replace(/\r\n/g,'\n');
function snapshot(s){return Object.fromEntries(editable.map(k=>[k,structuredClone(s[k]??null)]));}
async function update(store,s,p){
  const cmd=p.get('cmd'),step=question(s);
  const quoteChoice=step==='quote'&&(cmd==='quote:inspection'?'Site visit needed':cmd==='quote:details'?'Information available':'');
  const text=quoteChoice||p.get('text')||'';
  const old=JSON.stringify(s);
  const timed=['when','follow','timing','emailTiming'].includes(step);
  const picker=timed?fields(p):null;
  if(p.get('rev')!==s.rev)throw Error('STALE');
  if(s.locked){
    if(s.authorization){
      if(cmd==='complete'&&s.finished){await store.complete(s,p.get('index'));return;}
      if(!['resume','confirm-status'].includes(cmd)||s.finished)throw Error('STALE');
      if(cmd==='confirm-status'&&!plan(s).some(a=>a.kind==='package'))throw Error('STALE');
      if(await store.executeAuthorized(s,{statusOnly:cmd==='confirm-status'})){s.finished=true;await store.save(s,old);}
      return;
    }
    const rows=await store.rows(s),row=rows.at(-1);
    if(cmd==='approve'&&!s.finished&&row.state==='approval_pending'&&p.get('approval')===row.revision){
      await store.approve(row.id,row.revision);
      return;
    }
    if(cmd==='complete'&&s.finished){await store.complete(s,p.get('index'));return;}
    if(cmd!=='finish'||s.finished||rows.length!==plan(s).length||!rows.every(r=>r.state==='verified'))throw Error('STALE');
    s.finished=true;
  }else if((step==='composer'||step==='review'&&s.refinedReview&&s.editEmail)&&['compose:draft','compose:refine','compose:next','compose:pause','back'].includes(cmd)){
    s.composer=composer.readDraft(s,p);
    if(cmd==='compose:refine'){
      const before=s.composer.body;
      s.composer=composer.refine(s.composer,p.get('instruction'),p.get('paragraph'));
      if(s.actionFirst&&before!==s.composer.body)s.composer.manual=true;
    }
    if(cmd==='compose:next'){
      const d=s.composer,warning=composer.validate(s,d,{editing:true,waiting:!!s.emailReviewVersion});
      if(warning)d.notice=warning;
      else {
        const original=s.person.email;s.person.email=d.to;
        try{plan(s);if(s.destination)await store.prepare(s.emailReviewVersion?{...s,emailMode:'wait'}:s);d.readyKey=composer.key(s);if(s.actionFirst){d.sourceKey=d.readyKey;delete d.needsContextReview;}if(s.composerVersion===2)delete s.editEmail;else d.delivery=null;}
        catch{ s.person.email=original;d.notice='Check the recipient against the selected customer. No actions were authorized.'; }
      }
    }
    if(cmd==='back'){
      if(s.composerVersion===2)delete s.editEmail;
      else {
        const turn=s.turns.pop();
        if(turn)Object.assign(s,turn.before,{draft:turn.text,picker:turn.picker,scan:false});
      }
    }
    return store.save(s,old);
  }else if(step==='emailTiming'&&['email:now','email:schedule','back'].includes(cmd)){
    if(cmd==='back'){s.composer.readyKey='';}
    else {s.composer.delivery=cmd==='email:now'?composer.now(s.visitDate):composer.timing(combine(text,picker,s.visitDate),s.visitDate);}
    s.draft='';delete s.picker;return store.save(s,old);
  }else if(cmd==='exit'&&s.refinedReview&&step==='who'&&!s.turns.length){
    if(text.length>1350)throw Error('Shorten this entry.');
    s.draft=text;
    return store.save(s,old);
  }else if(cmd==='back'){
    if(step==='timing'){
      delete s.adjust;delete s.picker;s.draft='';
      return store.save(s,old);
    }
    if(timed)s.resume={step,picker,text,depth:s.turns.length};
    const turn=s.turns.pop();
    if(!turn)throw Error('STALE');
    Object.assign(s,turn.before,{draft:turn.text,picker:turn.picker,scan:false});
  }else if(step==='review'){
    if(s.actionFirst&&!s.destination&&['James','Odoo'].includes(cmd)){
      s.destination=cmd;
      return store.save(s,old);
    }
    if(cmd==='review:pause'&&s.composerVersion===2){
      if(composer.intent(s))s.composer=composer.draft(s);
      return store.save(s,old);
    }else if(cmd==='compose:edit'&&s.composerVersion&&composer.intent(s)){
      if(s.composerVersion===2){s.composer=composer.draft(s);s.editEmail=true;}
      else s.composer.readyKey='';
    }
    else if(/^timing:[1-9]$/.test(cmd)){
      if(s.composerVersion)throw Error('STALE');
      const i=Number(cmd.split(':')[1]);
      if(!plan(s)[i]||i>s.tasks.length&&!(s.follow&&s.follow!=='none'&&i===plan(s).length-1))throw Error('STALE');
      s.adjust=i;s.draft='';delete s.picker;
    }else if(cmd==='authorize'||(cmd==='authorize:wait'&&s.emailReviewVersion&&composer.intent(s))){
      if(s.emailReviewVersion&&composer.intent(s))s.emailMode=cmd==='authorize:wait'?'wait':'now';
      if(s.refinedReview&&s.editEmail)throw Error('Save edits before authorization.');
      if(s.composerVersion===2&&composer.intent(s)){
        const d=composer.draft(s),warning=composer.validate(s,d,{waiting:s.emailMode==='wait'});
        if(warning)throw Error('Check the email. '+warning);
        if(d.to!==s.person.email)throw Error('Check the recipient against the selected contact.');
      }
      const match=await store.prepare(s),digest=store.reviewHash(s,match);
      if(p.getAll(cmd==='authorize:wait'?'waitHash':'reviewHash').length!==1||p.get(cmd==='authorize:wait'?'waitHash':'reviewHash')!==digest||(!s.emailReviewVersion||p.has(cmd==='authorize:wait'?'waitMatch':'match'))&&p.get(cmd==='authorize:wait'?'waitMatch':'match')!==JSON.stringify(match))throw Error('STALE');
      // Do not implicitly authorize edits submitted with this request.
      for(const [i,a] of plan(s).entries()){
        if(a.kind==='package'||a.emailDraft){
          if(p.get('message'+i)!==undefined&&p.has('message'+i)&&normalized(p.get('message'+i))!==normalized(a.body||a.emailDraft.body))throw Error('Save edits before authorization.');
          if(p.has('subject'+i)&&p.get('subject'+i)!==(a.subject||a.emailDraft.subject))throw Error('Save edits before authorization.');
        }
      }
      if(p.get('attachment')||p.get('remove')||s.composerVersion&&[...p.keys()].some(k=>k.startsWith('compose')))throw Error('Save edits before authorization.');
      s.match=match;s.locked=true;s.authorization={digest,approvedRevision:s.rev,authorizedAt:new Date().toISOString()};
      await store.save(s,old);
      const beforeDispatch=JSON.stringify(s);
      if(await store.executeAuthorized(s)){s.finished=true;await store.save(s,beforeDispatch);}
      return;
    }else if(cmd==='lock'){
      if(s.flowVersion===2)throw Error('STALE');
      s.match=await store.prepare(s);
      if(p.get('match')!==JSON.stringify(s.match))throw Error('STALE');
      s.locked=true;
    }else if(cmd==='edit'){
      if(s.composerVersion)throw Error('STALE');
      s.messages={};s.subjects={};
      for(const [i,a] of plan(s).entries()){
        if(a.kind!=='package'&&!a.emailDraft)continue;
        const body=normalized(p.get('message'+i)).trim();
        if(!body||body.length>2500)throw Error('Check the email text.');
        s.messages[i]=body;
        const subject=p.get('subject'+i)?.trim();
        if(subject){if(subject.length>180||/[\r\n]/.test(subject))throw Error('Check the email subject.');s.subjects[i]=subject;}
      }
      if(p.get('remove'))delete s.attachment;
      if(p.get('attachment')){
        const content=p.get('attachment'),name=p.get('filename');
        if(!/^[\w .-]{1,96}\.txt$/i.test(name)||content.length>16000||content.includes('\0'))throw Error('Choose a small text attachment.');
        s.attachment={name,content};
      }
    }else throw Error('STALE');
  }else if(cmd==='scan'&&step==='who'){
    s.draft=await scan(p.get('image')||'');s.scan=true;
  }else if(['draft','pause'].includes(cmd)){
    if(text.length>1350)throw Error('Shorten this entry.');
    s.draft=text;s.picker=picker;
  }else{
    const before=snapshot(s);
    if(step==='destination'&&['James','Odoo'].includes(cmd))s.destination=cmd;
    else if((cmd===(s.scan?'confirm':'next')||quoteChoice)&&step!=='destination'){
      const input=timed?combine(text,picker,s.visitDate):text;
      if(step==='timing'){
        const slot=schedule(date(input,s.visitDate),clock(input),s.visitDate);
        if(s.adjust<=s.tasks.length){
          const task=s.tasks[s.adjust-1];
          Object.assign(task,slot,{label:actionLabel(task.label)});
        }
        else {s.follow=slot.due;s.followSlot=slot;if(s.followText)s.followText=actionLabel(s.followText);}
        // A corrected time must survive returning to the previous question, too.
        for(const turn of s.turns){
          const prior=turn.before;
          if(s.adjust<=s.tasks.length){
            const a=prior.tasks[s.adjust-1];
            if(a?.due)Object.assign(a,slot,{label:s.tasks[s.adjust-1].label});
            else if(a&&turn.picker&&prior.tasks.findIndex(x=>!x.due)===s.adjust-1)turn.picker=selection(slot);
          }else if(prior.follow&&prior.follow!=='none'){prior.follow=slot.due;prior.followSlot=slot;prior.followText=s.followText;}
          else if(turn.picker&&prior.tasks.every(a=>a.due))turn.picker=selection(slot);
        }
        delete s.adjust;delete s.picker;s.draft='';
        return store.save(s,old);
      }
      if(picker?.day&&!picker.clock){
        if(step==='when')composer.pendingTask(s).time=null;
        if(step==='follow')delete s.followSlot;
      }
      interpret(s,step,input);
      if(step==='who'&&(!s.person.name||!s.person.company))throw Error('Include the contact and company. You can also save a partial capture.');
      if(s.person.name.length>150||s.person.company.length>180||s.person.email?.length>254||s.person.role?.length>150||s.person.phone?.length>80||s.person.site?.length>400||s.person.website?.length>400)throw Error('Shorten the contact details.');
      if(s.tasks.length>1&&s.tasks.filter(a=>a.mail).length>1)throw Error('Combine email details into one package for this visit.');
    }else throw Error('STALE');
    const slot=step==='when'?s.tasks[before.tasks.findIndex(a=>!a.due&&!(s.composerVersion&&a.mail))]:step==='follow'&&s.follow!=='none'?s.followSlot:null;
    s.turns.push({before,text:slot?'':text,picker:slot?selection(slot):picker});
    delete s.messages;delete s.subjects;delete s.attachment;
    s.draft='';s.scan=false;delete s.picker;
    if(s.resume?.depth===s.turns.length&&s.resume.step===question(s)){
      s.draft=s.resume.text;s.picker=s.resume.picker;delete s.resume;
    }
  }
  await store.save(s,old);
}
module.exports={update,scan};
