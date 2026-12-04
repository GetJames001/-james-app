(function exposeCalendarSync(root, factory) {
  const refresh = typeof module === 'object' && module.exports ? require('./mail-refresh.js') : root.PersonalMailRefresh;
  const api = factory(refresh);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.JamesCalendarSync = api;
})(typeof window === 'undefined' ? globalThis : window, function buildCalendarSync(refresh) {
  'use strict';
  function localDay(date) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }
  function validDateOnly(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date=new Date(value+'T12:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10)===value;
  }
  function validInstant(value) {
    return typeof value==='string' && validDateOnly(value.slice(0,10)) && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
  }
  function displayedFlight(event) {
    if (!event || event.allDay || !validInstant(event.start) || !validInstant(event.end) || Date.parse(event.end)<=Date.parse(event.start)) return null;
    const title=String(event.title||'').trim();
    const designator=title.match(/\b([A-Z][A-Z0-9]|[0-9][A-Z])\s*[- ]?\s*(\d{1,4})(?![A-Za-z0-9])/);
    if (!designator || !(/^flight\b/i.test(title) || /(?:→|\bfrom\b.+\bto\b)/i.test(title))) return null;
    const route=title.match(/\bfrom\s+([A-Za-z][A-Za-z .'-]+?)\s+to\s+([A-Za-z][A-Za-z .'-]+)\s*$/i) || title.slice((designator.index||0)+designator[0].length).match(/:\s*([^→]+?)\s*→\s*(.+?)\s*$/);
    const ends=route?.slice(1).map(part=>part.trim().replace(/\s+/g,' ')) || [];
    const routeType=ends.length===2 && ends.every(part=>/^[A-Z]{3}$/.test(part)) ? 'airport' : ends.length===2 ? 'named' : '';
    return {key:JSON.stringify([designator[1],Number(designator[2]),Date.parse(event.start),Date.parse(event.end)]),routeType,route:ends.map(part=>part.toLowerCase()).join('>'),title};
  }
  function displayCalendarEvents(sourceEvents) {
    const buckets=new Map();
    const info=sourceEvents.map((event,index)=>{
      const flight=displayedFlight(event);
      if(flight){if(!buckets.has(flight.key))buckets.set(flight.key,[]);buckets.get(flight.key).push({event,index,flight});}
      return flight;
    });
    return sourceEvents.flatMap((event,index)=>{
      const flight=info[index];if(!flight)return [event];
      const bucket=buckets.get(flight.key);
      // If the source records explicitly disagree, keep each visible.
      const conflicted=['airport','named'].some(kind=>new Set(bucket.filter(row=>row.flight.routeType===kind).map(row=>row.flight.route)).size>1);
      if(conflicted || bucket.length===1)return [{...event,displayFlight:true}];
      if(bucket[0].index!==index)return [];
      const representative=bucket.find(row=>row.flight.routeType==='named') || bucket.find(row=>row.flight.routeType==='airport') || bucket[0];
      return [{...representative.event,displayFlight:true,displaySourceCount:bucket.length}];
    });
  }
  function flightCardTitle(event, fallback) {
    const title=String(event?.title || fallback || '');
    if(!event?.displayFlight)return title;
    const compact=title.match(/^[^:]{0,48}?\b([A-Z0-9]{2})\s*-?\s*(\d{1,4})\s*:\s*(.+?\s*→\s*.+)$/);
    return compact?`${compact[1]} ${compact[2]} · ${compact[3]}`:title;
  }
  function flightTimeLabel(event, timeZone) {
    if(!event?.displayFlight || !validInstant(event.start) || !validInstant(event.end))return '';
    const start=new Date(event.start),end=new Date(event.end);
    const days=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'numeric',day:'numeric'});
    const date=days.format(start)===days.format(end)?{}:{month:'short',day:'numeric'};
    const clock=new Intl.DateTimeFormat('en-US',{...date,timeZone,hour:'numeric',minute:'2-digit',timeZoneName:'short'});
    return `${clock.format(start)} – ${clock.format(end)}`;
  }
  function eventsForDay(sourceEvents, now = new Date()) {
    const date=localDay(now), start=new Date(now.getFullYear(),now.getMonth(),now.getDate()), end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
    const timed=[],allDay=[];let invalidCount=0;
    for(const event of sourceEvents) {
      if(event.allDay) {
        if(!validDateOnly(event.start) || !validDateOnly(event.end) || event.end<=event.start) {invalidCount++;continue;}
        if(event.start<=date && date<event.end) allDay.push(event);
        continue;
      }
      if(!validInstant(event.start) || !validInstant(event.end) || Date.parse(event.end)<=Date.parse(event.start)) {invalidCount++;continue;}
      const eventStart=new Date(event.start),eventEnd=new Date(event.end);
      if(eventStart>=end || eventEnd<=start) continue;
      const clock=value=>`${String(value.getHours()).padStart(2,'0')}:${String(value.getMinutes()).padStart(2,'0')}`;
      const row=[eventStart<start?'00:00':clock(eventStart),eventEnd>=end?'24:00':clock(eventEnd),String(event.title || 'Untitled event'),String(event.location || event.calendarName || 'Appointment')];
      row[5]=event;
      timed.push(row);
    }
    timed.sort((a,b)=>Date.parse(a[5].start)-Date.parse(b[5].start) || String(a[5].id).localeCompare(String(b[5].id)));
    return {date,timed,allDay,invalidCount};
  }
  function appointmentDays(value, mode='day') {
    if(!validDateOnly(value) || !['day','week'].includes(mode)) throw new Error('Invalid appointment date or view');
    const start=new Date(value+'T12:00:00');
    return Array.from({length:mode==='week'?7:1},(_,index)=>{
      const day=new Date(start.getFullYear(),start.getMonth(),start.getDate()+index,12);
      return {date:localDay(day),day};
    });
  }
  function mergePartial(previous, response) {
    if(response.complete !== false && response.partial !== true) return response.events.slice();
    const completed=new Set(response.completedCalendarIds || []);
    const output=previous.filter(event=>!completed.has(event.calendarId));
    const seen=new Map(output.map((event,index)=>[`${event.calendarId || ''}:${event.id}`,index]));
    for(const event of response.events) {
      const key=`${event.calendarId || ''}:${event.id}`;
      if(seen.has(key)) output[seen.get(key)]=event;
      else {seen.set(key,output.length);output.push(event);}
    }
    return output;
  }
  async function readCalendar(fetchImpl, { timeoutMs=30000, setTimeoutFn=setTimeout, clearTimeoutFn=clearTimeout } = {}) {
    const controller=new AbortController(); let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeoutFn(()=>{controller.abort();reject(new Error('Calendar request timed out'));},timeoutMs);});
    let httpStatus = null;
    const failure = (data=null, message='Calendar unavailable') => {
      const error = new Error(message);
      error.calendarCode = data && data.code === 'GOOGLE_CALENDAR_READ_FAILED' ? 'GOOGLE_CALENDAR_READ_FAILED' : 'CALENDAR_UNAVAILABLE';
      error.calendarStage = data && ['CONNECTION_STORE','TOKEN_REFRESH','CALENDAR_LIST','EVENT_READ'].includes(data.stage) ? data.stage : 'UNKNOWN';
      error.httpStatus = httpStatus;
      return error;
    };
    try {
      return await Promise.race([timeout,(async()=>{
        let response;
        try { response=await fetchImpl('/api/google/events',{cache:'no-store',credentials:'same-origin',signal:controller.signal}); }
        catch { throw failure(); }
        httpStatus = Number.isInteger(response?.status) ? response.status : null;
        let data;
        try { data=await response.json(); } catch { throw failure(); }
        if(!response.ok || !data || typeof data !== 'object' || !data.connected || !Array.isArray(data.events)) throw failure(data);
        return data;
      })()]);
    } catch (error) {
      if (error?.calendarCode) throw error;
      throw failure(null,error?.message === 'Calendar request timed out' ? 'Calendar request timed out' : 'Calendar unavailable');
    } finally {clearTimeoutFn(timer);}
  }
  function createCalendarRefreshController(options) {
    let controller=null, epoch=0;
    return {
      start(){
        if(controller)return;
        const lifecycle=++epoch;
        controller=refresh.createPersonalMailRefreshController({
          ...options,fetchMail:options.fetchEvents,isMailOpen:options.isCalendarOpen,
          pollIntervalMs:options.pollIntervalMs || 60000,minimumRefreshMs:options.minimumRefreshMs || 5000,
          onSuccess:(data,reason)=>{if(lifecycle===epoch)options.onSuccess(data,reason);},
          onError:(error,reason)=>{if(lifecycle===epoch)options.onError(error,reason);}
        });controller.start();
      },
      stop(){++epoch;if(controller)controller.stop();controller=null;},
      refresh(reason){return controller?controller.refresh(reason):Promise.resolve({skipped:'stopped'});},
      pageChanged(){if(controller)controller.pageChanged();},
      isPolling(){return controller?controller.isPolling():false;}
    };
  }
  return {appointmentDays,eventsForDay,displayCalendarEvents,flightCardTitle,flightTimeLabel,mergePartial,readCalendar,createCalendarRefreshController};
});

