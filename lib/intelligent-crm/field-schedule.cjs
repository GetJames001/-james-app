'use strict';
// Legacy deterministic walkthrough anchor; newly captured work visits pass their persisted Pacific date.
const anchor='2026-12-07',timeZone='America/Los_Angeles';
const pad=n=>String(n).padStart(2,'0');
const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const days='monday tuesday wednesday thursday friday saturday sunday'.split(' ');
const tokens=/\b(?:\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}(?:\/\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|(?:a week|one week|1 week|seven days|7 days|two weeks|2 weeks)(?: later| from (?:now|today))?|next week|today|now|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
const localDay=now=>new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const plus=(n,base=anchor)=>new Date(Date.parse(base)+n*86400000).toISOString().slice(0,10);
function valid(day,base=anchor){
  return /^\d{4}-\d\d-\d\d$/.test(day)&&day>=base&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().startsWith(day);
}
function date(text,base=anchor){
  const words=text.toLowerCase().match(tokens)||[];
  if(words.length!==1)return '';
  const [w]=words;
  if(w.includes('-'))return valid(w,base)?w:'';
  const m=months.indexOf(w.slice(0,3));
  if(m!==-1||w.includes('/')){
    const nums=w.match(/\d+/g);
    const month=m===-1?+nums.shift():m+1;
    const [day,year]=nums;
    const suffix='-'+pad(+day);
    let value=(year||base.slice(0,4))+'-'+pad(month)+suffix;
    if(!year&&value<base){if(base!==anchor)return '';value=String(Number(base.slice(0,4))+1)+value.slice(4);}
    return valid(value,base)?value:'';
  }
  if(days.includes(w)){const weekday=(new Date(base).getUTCDay()+6)%7;return plus((days.indexOf(w)-weekday+7)%7||7,base);}
  if(w==='tomorrow')return plus(1,base);
  if(w==='now'||w==='today')return base;
  return plus(/^(two|2) /.test(w)?14:7,base);
}
const invalid=()=>{throw Error('Check the time. Use one Pacific time, such as 9:30 AM.');};
function clock(text){
  let raw=text.toLowerCase().replace(/\b([ap])\s*\.\s*m\.?/g,'$1m');
  if(/\b(?:or|between|until|instead|except|not|cancel)\b/.test(raw))invalid();
  raw=raw.replace(/\b(\d{1,2}(?::\d\d)?)\s+(?:in the )?(morning|afternoon|evening)\b/g,(_,n,part)=>n+(part==='morning'?' am':' pm'))
    .replace(/\bat (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,(_,word)=>'at '+(' one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(word)));
  if(/\bat\s+(?:twenty|quarter|half|ten past)|\b(?:past|to) (?:nine|ten|eleven|noon)\b/.test(raw))invalid();
  if(/\b(?:[ecm][sd]?t|utc|gmt|eastern|central|mountain)\b/i.test(raw))invalid();
  if(/\bat \d{1,2}\s*(?:-|to\b)\s*\d|\d:\d{3}|\bat \d{3,}\b/.test(raw))invalid();
  const matches=[...raw.matchAll(/\b(?:at\s+(\d{1,2})(?::(\d\d))?\s*(am|pm)?|(\d{1,2})(?::(\d\d))?\s*(am|pm)|(\d{1,2}):(\d\d)|noon|midnight)\b/g)];
  if(!matches.length){
    if(/\b(?:at\s+\d|at\s+(?:[a-z]+\s+)?(?:past|after|before)|morning|afternoon|evening|\d+:)/.test(raw))invalid();
    return null;
  }
  const [v]=matches;
  if(matches.length!==1||raw[v.index+v[0].length]===':')invalid();
  if(v[0]==='noon')return '12:00';
  if(v[0]==='midnight')return '00:00';
  let h=Number(v[1]||v[4]||v[7]),min=Number(v[2]||v[5]||v[8]||0);
  const period=v[3]||v[6];
  if(min>59||h>23||(period&&(h<1||h>12)))invalid();
  if(period)h=h%12+(period==='pm'?12:0);
  else if(h>=1&&h<=7&&!/^(\D*)0\d/.test(v[0]))h+=12;
  return pad(h)+':'+pad(min);
}
const pacific=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function schedule(due,time=null,base=anchor){
  if(!valid(due,base))throw Error('Choose one date on or after '+base+'.');
  let dueAt=null;
  if(time!==null){
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))invalid();
    // Both Pacific offsets are checked against the IANA rules. Reject gaps and folds.
    const candidates=[7,8].map(n=>new Date(due+'T'+time+':00-0'+n+':00'))
      .filter(d=>pacific.format(d)===due+' '+time);
    if(candidates.length!==1)throw Error('Choose another time. This Pacific time is skipped or repeated when clocks change.');
    dueAt=candidates[0].toISOString();
  }
  return {due,time,timeZone,dueAt};
}
function display(a){
  if(!a.due)return 'Date needed';
  if(!a.timeZone)return a.due;
  const [h,m]=(a.time||'00:00').split(':');
  return a.due+' · '+(a.time?String(+h%12||12)+':'+m+' '+(+h>=12?'PM':'AM'):'No set time')+' · Pacific time';
}
function fields(p){
  return Object.fromEntries(['day','clock','minute','period'].map(k=>[k,(p.get(k)||'').slice(0,16)]));
}
function combine(text,f,base=anchor){
  if(!f.day&&!f.clock)return text;
  const {day,clock:hour,minute,period}=f;
  if(day&&!valid(day,base))throw Error('Choose a valid date.');
  if(hour&&(!/^(?:[1-9]|1[0-2])(?::[0-5]\d)?$/.test(hour)||!['AM','PM'].includes(period)||minute&&!/^[0-5]\d$/.test(minute)))invalid();
  const stated=date(text,base);
  if(day&&text.trim()&&!stated&&!clock(text))throw Error('Choose the calendar date or clear the conflicting text.');
  if(stated&&day&&stated!==day)throw Error('Choose one date. The calendar and the text disagree.');
  const time=hour?hour+(hour.includes(':')?'':':'+(minute||'00'))+' '+period:'';
  if(time&&clock(text)&&clock(time)!==clock(text))invalid();
  return [text,stated?'':day,clock(text)?'':time].filter(Boolean).join(' ');
}
function actionLabel(label){
  const plain=label.replace(tokens,'').replace(/\b(?:at\s+)?(?:\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\.?)?(\s+in the (?:morning|evening|afternoon))?|noon|midnight)\s*$/i,'')
    .replace(/(?:\s+(?:on|by|next|at|in|for))+\s*$/i,'').trim()||label;
  return clock(label)?plain:label.replace(tokens,"").trim()||label;
}
function selection(slot){
  const [h,m]=(slot.time||'').split(':');
  return {day:slot.due||'',clock:h?String(+h%12||12):'',minute:m||'00',period:+h>=12?'PM':'AM'};
}
const hasDate=text=>!!text.toLowerCase().match(tokens);
module.exports={hasDate,actionLabel,selection,anchor,localDay,date,clock,schedule,display,fields,combine,plus};
