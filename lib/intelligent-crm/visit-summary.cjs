'use strict';
const {display}=require('./field-schedule.cjs');
const style=`
main.closing{padding:clamp(16px,3vw,42px);justify-content:center;min-height:auto}
.closing .progress,.closing .suggest,.closing .wave,.closing h1,.closing .kicker,.closing .land{display:none}
.closing .stage,.closing .foot{display:flex;width:min(100%,640px);margin:0 auto;flex:none}
.closing .foot{margin-top:1.25em;justify-content:space-between;flex-wrap:wrap}
.closing .card{width:100%;min-height:0;padding:clamp(20px,3.3vw,44px);background:linear-gradient(135deg,#0b2846,#04182f 80%);border:1px solid #b69b63;border-radius:22px;box-shadow:0 18px 42px #0003}
.closing .card h2{color:#ffe4ab;font:normal clamp(32px,4vw,48px)/1.08 Georgia,serif;letter-spacing:-.025em;margin:0 0 .35em;text-shadow:none}
.closing .card p{line-height:1.45;margin:.45em 0}
.outcomes{padding:.75em 0;margin:1.15em 0;border-block:1px solid #d9ba7244;list-style:none}
.outcomes li{padding:.4em 0;display:flex;gap:.75em;align-items:baseline;line-height:1.35}
.outcomes .check{color:#78e4ae;font-size:1.1em;font-weight:600;line-height:1}
.outcomes .pending{color:#f8dca4}.closing .warm{color:#efd7a8}
.card .records{margin:1em 0 0;font-size:.86em;color:#bacbde;overflow-wrap:anywhere}
.card .records summary{font-size:1em;color:#efd7a8;cursor:pointer;padding:.6em .8em;min-height:44px;display:inline-flex;align-items:center;margin-top:0;border-color:#e4be7659}
.records p{font-variant-numeric:tabular-nums}.records .choice{margin:.75em 0}
@media(max-width:600px){main.closing{padding:10px}.closing .foot a{min-width:0;padding:.6em .75em}.closing .card{font-size:16px}}
`;
function verified(row){return row?.state==='verified'&&!!row.receipt?.recordId&&!!row.receipt.verifiedAt;}
function when(a){
  if(!a.due)return '';
  const day=new Date(a.due+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',timeZone:'UTC',...(a.due.startsWith('2026')?{}:{year:'numeric'})});
  return day+(a.time?' at '+display(a).split(' · ').slice(1).join(' '):'');
}
function outcome(row,done=false){
  const a=row.payload;
  switch(row.kind){
    case 'visit':return 'Customer and visit notes saved · '+(a.destination==='Odoo'?'Employer CRM (fictional)':'My CRM (fictional)');
    case 'note':return 'CRM note saved in private QA';
    case 'emailActivity':return 'Email activity recorded · '+(a.destination==='Odoo'?'Employer CRM (fictional)':'My CRM (fictional)');
    case 'emailDraft':return 'Email draft saved';
    case 'emailSend':case 'package':return 'Email send simulated · No email delivered';
    case 'followup':return 'Follow-up scheduled for '+when(a);
    case 'task':{
      if(a.awaiting==='scheduled-email')return 'Email task scheduled for '+when(a)+' · Draft saved, not sent';
      if(a.awaiting)return a.label+' · Pending';
      const what=/^(follow[ -]?up|check in|circle back)/i.test(a.label)?'Follow-up':
        /^(call|phone)\b/i.test(a.label)?'Call':
        /^(?:prepare|send|provide|deliver) (?:the |a |an )?(?:revised |updated )?quote\b|^quote\b/i.test(a.label)?'Quote':
        a.label.charAt(0).toUpperCase()+a.label.slice(1);
      return done?what+' · Completion recorded':what+' scheduled for '+when(a);
    }
  }
}
function pending(row){
  const name=({visit:'Your visit',package:'Your email',task:'This task',note:'Your note',followup:'Your follow-up',emailDraft:'Your draft',emailSend:'Your email',emailActivity:'Your email activity'})[row?.kind]||'This step';
  if(!row||row.state==='approval_pending')return name+' still needs approval.';
  if(row.state==='failed'){
    if(row.kind==='package'||row.kind==='emailSend')return 'The simulated send failed. No email was delivered.';
    if(row.kind==='task'||row.kind==='followup')return 'I couldn’t schedule this. It still needs attention.';
    return name+' couldn’t be saved. Please review it.';
  }
  return 'I couldn’t confirm this step yet. Check details before trying again.';
}
function summary({company,savedVisit=true,success,lines,remaining=[],details,esc}){
  const checks=lines.map(x=>`<li><span aria-hidden="true" class="check">✓</span><span>${esc(x)}</span></li>`).join('');
  const waiting=remaining.map(x=>`<li class="pending">${esc(x)}</li>`).join('');
  return `<p>Your visit with ${esc(company)} ${savedVisit?'has been saved.':'is awaiting verified save.'}</p>
    <ul class="outcomes">${checks}${waiting}</ul>
    ${success?'<p class="warm">Everything is up to date. Ready for your next stop?</p>':''}
    <details class="records"><summary>View details</summary>${details}</details>`;
}
function details(rows,esc){
  return rows.map(r=>`<p>${esc(r.payload.label||r.kind)} · ${esc(r.state)}${r.receipt?' · Record '+esc(r.receipt.recordId)+' · '+esc(r.receipt.verifiedAt):''}${r.payload.due?'<br>'+esc(display(r.payload)):''}</p>`).join('');
}
module.exports={style,verified,outcome,pending,summary,details};
