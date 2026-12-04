
const $ = s => document.querySelector(s);
let lastCalendarGeometry = '';
const renderAppointmentView=()=>{},renderQuickCalendar=()=>{},openCalendarEvent=()=>{};
const data=['Flight: AA 3015 from LAS to ORD','Flight to Chicago (AA 3015)','American AA 3015: Las Vegas → Chicago'].map((title,i)=>({id:String(i),title,location:'Las Vegas → Chicago',start:'2026-12-03T14:09:00-08:00',end:'2026-12-03T17:58:00-08:00'}));
const events=JamesCalendarSync.displayCalendarEvents(data).map(e=>['16:09','19:58',e.title,e.location,null,e]);
const timeFn=JamesCalendarSync.flightTimeLabel;
JamesCalendarSync.flightTimeLabel=(e)=>timeFn(e,'America/Chicago');
const mins = (t) => { const [h,m] = t.split(':').map(Number); return (h-7)*60+m; };
const pretty = (t) => { let [h,m] = t.split(':').map(Number); const s = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${String(m).padStart(2,'0')} ${s}`; };
const timeToDate = (t) => { const [h,m] = t.split(':').map(Number); const d = new Date(); d.setHours(h,m,0,0); return d; };

function calendarPixelsPerMinute(calendar) {
  const hour = calendar.querySelector('.hour');
  const configuredHeight = parseFloat(
    getComputedStyle(calendar).getPropertyValue('--calendar-hour-height')
  );
  const hourHeight = configuredHeight || hour?.getBoundingClientRect().height || 60;
  return hourHeight / 60;
}

function calendarEventLayouts(calendarEvents, pixelsPerMinute) {
  const layouts = calendarEvents.map((event, index) => ({
    event,
    index,
    start: Math.max(0, mins(event[0])),
    end: Math.min(720, mins(event[1])),
    lane: 0,
    laneCount: 1
  }));
  const appointments = layouts
    .filter(({ event }) => !event[4])
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let active = [];
  let group = [];

  const finishGroup = () => {
    const laneCount = group.reduce(
      (count, item) => Math.max(count, item.lane + 1),
      1
    );
    group.forEach(item => { item.laneCount = laneCount; });
    group = [];
  };

  appointments.forEach(item => {
    active = active.filter(activeItem => activeItem.end > item.start);
    if (!active.length && group.length) finishGroup();

    const occupiedLanes = new Set(active.map(activeItem => activeItem.lane));
    while (occupiedLanes.has(item.lane)) item.lane += 1;

    active.push(item);
    group.push(item);
  });
  if (group.length) finishGroup();

  return layouts
    .sort((a, b) => a.index - b.index)
    .map(layout => ({
      ...layout,
      top: layout.start * pixelsPerMinute,
      height: Math.max(18, (layout.end - layout.start) * pixelsPerMinute)
    }));
}

function positionEventLane(button, calendar, { lane, laneCount }) {
  button.classList.remove('event-overlap');
  button.style.removeProperty('left');
  button.style.removeProperty('right');
  if (laneCount < 2 || !calendar.clientWidth) return;

  const styles = getComputedStyle(calendar);
  const leftInset = parseFloat(styles.getPropertyValue('--event-left')) || 78;
  const rightInset = parseFloat(styles.getPropertyValue('--event-right')) || 8;
  const gap = 4;
  const availableWidth = calendar.clientWidth - leftInset - rightInset;
  const laneWidth = (availableWidth - gap * (laneCount - 1)) / laneCount;

  button.classList.add('event-overlap');
  button.style.left = `${leftInset + lane * (laneWidth + gap)}px`;
  button.style.right = `${rightInset + (laneCount - lane - 1) * (laneWidth + gap)}px`;
}

function relayoutCalendar({ force = false, allowHidden = false } = {}) {
  const calendar = $('#calendar');
  if (!calendar) return false;

  const visible = calendar.clientWidth > 0 && calendar.getClientRects().length > 0;
  if (!visible && !allowHidden) return false;

  const pixelsPerMinute = calendarPixelsPerMinute(calendar);
  const geometry = `${calendar.clientWidth}:${pixelsPerMinute}`;
  if (visible && !force && geometry === lastCalendarGeometry) return false;

  calendarEventLayouts(events, pixelsPerMinute).forEach(layout => {
    const eventButton = calendar.querySelector(
      `.event[data-event-index="${layout.index}"]`
    );
    if (!eventButton) return;

    eventButton.style.top = `${layout.top}px`;
    eventButton.style.height = `${layout.height}px`;
    positionEventLane(eventButton, calendar, layout);
  });

  const now = new Date();
  const nowMinutes = (now.getHours() - 7) * 60 + now.getMinutes();
  const marker = calendar.querySelector('.now');
  if (marker) {
    marker.style.top = `${Math.max(
      0,
      Math.min(720 * pixelsPerMinute, nowMinutes * pixelsPerMinute)
    )}px`;
  }

  if (visible) lastCalendarGeometry = geometry;
  return true;
}

function buildCalendar(){
  const c=$('#calendar');lastCalendarGeometry='';c.replaceChildren();
  for(let h=7;h<=19;h++) {
    const r=document.createElement('div');r.className='hour';const span=document.createElement('span');
    span.textContent=`${h>12?h-12:h}:00 ${h>=12?'PM':'AM'}`;r.append(span);c.append(r);
  }
  events.forEach((e,index)=>{
    if(e[4]==='open' || mins(e[1])<=0 || mins(e[0])>=720)return;
    const button=document.createElement('button');button.className=`event ${e[4] || ''}`;button.dataset.eventIndex=index;
    if(e[4]==='travel'){button.setAttribute('aria-label',e[3]);button.title=e[3];}
    else {const title=document.createElement('b'),location=document.createElement('small');title.textContent=JamesCalendarSync.flightCardTitle(e[5],e[2]);location.textContent=e[3];button.append(title);const timing=JamesCalendarSync.flightTimeLabel(e[5]);if(timing){const label=document.createElement('small');label.textContent=timing;button.append(label);button.title=e[2]+' · '+timing;}button.append(location);}
    button.onclick=()=>openCalendarEvent(e);c.append(button);
  });
  const marker=document.createElement('div');marker.className='now';c.append(marker);relayoutCalendar({force:true,allowHidden:true});
  renderAppointmentView();
  renderQuickCalendar();

}


buildCalendar();
const card=document.querySelector('.calendar .event');
const lines=card.querySelectorAll('small');
const timing=lines[0];
const range=document.createRange();range.selectNodeContents(timing);
const t=range.getBoundingClientRect(),r=card.getBoundingClientRect();
const fits=t.left>=r.left&&t.right<=r.right&&t.top>=r.top&&t.bottom<=r.bottom;
const pass=document.querySelectorAll('.event').length===1&&timing.textContent==='4:09 PM CST – 7:58 PM CST'&&fits;
document.querySelector('#result').textContent=(pass?'PASS':'FAIL')+' · '+document.documentElement.clientWidth+' px viewport · full time '+(fits?'fits':'clips')+' · one card';
