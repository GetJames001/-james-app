'use strict';

function tripDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function validTrip(trip) {
  if (!trip || typeof trip.title !== 'string' || !trip.title.trim() || trip.title.length > 120 ||
      !tripDate(trip.start) || (trip.end && (!tripDate(trip.end) || trip.end < trip.start)) ||
      !Array.isArray(trip.stops) || !trip.stops.length || trip.stops.length > 20 ||
      !trip.stops.every(stop => typeof stop === 'string' && stop.length > 0 && stop.length <= 500)) return false;
  if (trip.drivingLegs !== undefined && !validDrivingLegs(trip.drivingLegs)) return false;
  if (!trip.route) return true;
  try {
    const url = new URL(trip.route);
    return url.origin === 'https://driveweatherapp.com' && !url.username && !url.password &&
      url.pathname === '/download' && url.searchParams.has('data') && trip.route.length < 12000;
  } catch { return false; }
}

function tripGroup(trip, today) {
  if (trip.start > today) return 'Upcoming trips';
  // An undated end is already displayed on the calendar as a single saved day.
  if ((trip.end || trip.start) < today) return 'Past trips';
  return 'Current trips';
}

function travelView(trips, today, opened) {
  const historical = opened && tripGroup(opened,today)==='Past trips' ? opened : null;
  if (historical) return {groups:[],guide:null,historical};
  const groups = ['Current trips','Upcoming trips'].map(name=>({
    name,items:trips.filter(trip=>tripGroup(trip,today)===name)
  }));
  return {groups,guide:opened||groups.flatMap(group=>group.items)[0]||null,historical:null};
}

function travelDestination(trip) {
  if (!trip) return null;
  const clean = (value, max) => typeof value === 'string' && value.length <= max &&
    !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : '';
  const alias = {
    chicago: 'Chicago, IL', 'chicago trip': 'Chicago, IL', 'chicago interview trip': 'Chicago, IL', 'chicago o’hare': 'Chicago, IL',
    "chicago o'hare": 'Chicago, IL', la: 'Los Angeles, CA', 'l.a.': 'Los Angeles, CA',
    'los angeles': 'Los Angeles, CA', 'los angeles trip': 'Los Angeles, CA'
  };
  const explicit = clean(trip.destinationCity,100)||clean(trip.destination,100);
  const inferred = clean(trip.title,120).match(/(?:^|\s)to\s+(.+?)(?:\s+[·–-]\s+driving)?$/i)?.[1];
  const selected = explicit||alias[clean(trip.title,120).toLowerCase()]||inferred||'';
  const rawZip=clean(trip.destinationZip,10)||clean(trip.destinationPostalCode,10);
  const zip=/^\d{5}(?:-\d{4})?$/.test(rawZip)?rawZip:'';
  const state=clean(trip.destinationState,50);
  const city=state&&selected&&!selected.includes(',')?selected+', '+state:(alias[selected.toLowerCase()]||selected);
  const country=clean(trip.destinationCountry,2).toUpperCase()||'US';
  if (!city && !zip) return null;
  return {city,zip:country==='US'?zip:'',country};
}

function travelForecastRequest(trip,today) {
  const place=travelDestination(trip), group=tripGroup(trip,today);
  if (!place||group==='Past trips') return null;
  if (!place.city&&!place.zip) return null;
  return new URLSearchParams({date:group==='Current trips'?'today':trip.start,country:place.country,
    ...(place.city?{location:place.city}:{}),...(place.zip?{postalCode:place.zip}:{})});
}

function mountTravel({list, read, save}) {
  const panel = document.getElementById('travelCards');
  if (!panel) return;
  const section = document.getElementById('travel');
  const tileStatus = document.getElementById('briefingTravelStatus');
  const suffix = '.james-trip.json';
  let request = 0;
  let savedTrips = [];
  let tripsStatus = 'not_loaded', loadedAt = null, pendingTrips = null;
  let cache = new Map();
  const tripEnd = trip => trip.end || trip.start;
  function tripsOn(date) {
    return savedTrips.filter(trip => trip.start <= date && tripEnd(trip) >= date);
  }
  const tag = (name, text) => {
    const node = document.createElement(name);
    node.textContent = text;
    return node;
  };
  const displayDate = value => new Date(value + 'T12:00:00').toLocaleDateString(undefined,
    {weekday:'short', month:'short', day:'numeric', year:'numeric'});
  function card(trip) {
    const item = document.createElement('article');
    item.append(tag('h4', trip.title), tag('p', displayDate(trip.start) + ' – ' + (trip.end ? displayDate(trip.end) : 'End date open')));
    if (trip.id) item.id = 'trip-' + trip.id;
    for (const stop of trip.stops) {
      if (/^The original Drive Weather route shows .+ and omits .+\.$/i.test(stop.trim())) continue;
      item.append(tag('p', stop.replace(/Leave Sunstone, Las Vegas\b/i,'Leave Northwest Las Vegas')));
    }
    for(const leg of tripDirections(trip)){
      const link=tag('a',leg.label+' · Google Maps');
      link.href=leg.url;link.target='_blank';link.rel='noopener noreferrer';
      const row=tag('p','');row.append(link);item.append(row);
    }
    if (trip.route) {
      const details=tag('details','');details.append(tag('summary','Saved Drive Weather link'));
      details.append(tag('p','An app-shared link, not a live weather connection.'));
      const link = tag('a', 'Original shared link');
      link.href = trip.route;
      link.rel = 'noreferrer';
      details.append(link);item.append(details);
    }
    return item;
  }
  const stopsGuide={
    Reno:{name:'Truckee Riverwalk',coords:[39.52,-119.81]},
    Bend:{name:'Drake Park & Mirror Pond',coords:[44.06,-121.32]},
    Eugene:{name:'Fifth Street Public Market',coords:[44.05,-123.09]}
  };
  const mapLink=query=>'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query);
  let guideTrip=null,guideDay='',guideSequence=0;
  const sightsCache=new Map(),photoCache=new Map();
  function photoURL(value){
    try {const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&
      ['upload.wikimedia.org','thumb.wikimedia.org'].includes(u.hostname)?u.href:'';}catch{return '';}
  }
  function sourceLink(value){
    try {const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&
      u.hostname==='commons.wikimedia.org'?u.href:'';}catch{return '';}
  }
  function credit(photo){
    if(!photo?.credit||!sourceLink(photo.sourceUrl))return null;
    const node=tag('a',photo.credit+(photo.license?' · '+photo.license:''));
    node.className='trip-photo-credit';node.href=sourceLink(photo.sourceUrl);
    node.target='_blank';node.rel='noopener noreferrer';return node;
  }
  function makeGuideCard(title,description,query,nearby=false,photo){
    const wrap=tag('div','');wrap.className='trip-sight';
    const link=tag('a','');link.className='mag-tile';link.href=mapLink(query);link.target='_blank';link.rel='noopener noreferrer';
    const url=photoURL(photo?.imageUrl);
    if(url){
      const img=document.createElement('img');img.src=url;img.alt='';img.loading='lazy';
      img.referrerPolicy='no-referrer';img.onerror=()=>img.remove();link.append(img);
    }
    const label=tag('span',title);label.append(tag('small',description));
    if(nearby)label.prepend(tag('small','Near you'));
    link.append(label,tag('i','→'));wrap.append(link);
    const attribution=url&&credit(photo);if(attribution)wrap.append(attribution);
    return wrap;
  }
  async function renderGuide(trip,today){
    const generation=++guideSequence;
    guideTrip=trip;guideDay=today;
    const host=document.getElementById('tripPlaces'),wrap=document.getElementById('tripGuide'),jump=document.getElementById('tripGuideJump');
    const hero=section.querySelector('.travel-feature'),attribution=document.getElementById('tripCoverCredit');
    hero.style.removeProperty('--trip-cover');attribution.replaceChildren();host.replaceChildren();
    const destination=travelDestination(trip);
    const road=Boolean(trip?.route||trip?.drivingLegs||trip?.mode==='driving');
    const end=destination?.city;
    wrap.hidden=jump.hidden=!trip||(!road&&!destination);
    if(wrap.hidden)return;
    jump.textContent=road?'Along the way':'Things to do';
    const title=document.getElementById('tripGuideTitle');
    title.textContent=road?'Along the way':end?'Things to do in '+end:'Things to do';
    if(road){
      const stops=[];
      for(const line of trip.drivingLegs ? [] : trip.stops){
        for(const match of line.matchAll(/(?:overnight[^.]{0,90}? in |stop in )([A-Z][a-z]+(?: [A-Z][a-z]+)*)/g)){
          if(!stops.includes(match[1]))stops.push(match[1]);
        }
      }
      if(end&&!stops.includes(end))stops.push(end);
      const pos=tripGroup(trip,today)==='Current trips'?window.jamesLocation?.point():null;
      const cards=stops.map(city=>{
        const known=stopsGuide[city];
        const close=pos&&known&&Math.hypot((pos.latitude-known.coords[0])*111,(pos.longitude-known.coords[1])*111*Math.cos(pos.latitude*Math.PI/180))<20;
        return makeGuideCard(city,known?.name||'Explore this stop',(known?.name||'Things to see')+' in '+city,close);
      });
      host.replaceChildren(...cards);
    }else host.append(tag('p','Finding sights…'));
    const params=new URLSearchParams({source:'travel-destination',...(end?{city:end}:{}),...(destination?.zip?{zip:destination.zip.slice(0,5)}:{})});
    let data;
    if(destination?.country==='US'&&(end||destination.zip))try{
      const key=params.toString();
      if(!photoCache.has(key)){
        const response=await fetch('/api/lifestyle/feed?'+key);
        if(response.ok){
          const result=await response.json();
          if(result?.destination&&Array.isArray(result.items)&&result.items.length){
            if(photoCache.size>=12)photoCache.delete(photoCache.keys().next().value);
            photoCache.set(key,result);
          }
        }
      }
      data=photoCache.get(key);
    }catch{}
    if(generation!==guideSequence||!section.classList.contains('active'))return;
    if(data){
      const place=typeof data.destination==='string'?data.destination:end;
      const cover=photoURL(data.cover?.imageUrl);
      if(cover){
        hero.style.setProperty('--trip-cover','url('+JSON.stringify(cover)+')');
        const link=credit(data.cover);if(link)attribution.append(link);
      }
      const cards=data.items.slice(0,4).filter(p=>typeof p.title==='string').map(p=>
        makeGuideCard(p.title,place||'Local attraction',p.title+' in '+(place||end||destination.zip),false,p));
      if(!road)host.replaceChildren(...cards);else host.append(...cards);
      if(!road&&place)title.textContent='Things to do in '+place;
      if(cards.length)return;
    }
    if(road){wrap.hidden=jump.hidden=!host.children.length;return;}
    let names=[];
    if(end&&destination.country==='US'&&!destination.zip)try{
      if(!sightsCache.has(end)){
        const response=await fetch('/api/lifestyle/feed?source=sights&city='+encodeURIComponent(end));
        if(response.ok){
          const result=await response.json();
          if(Array.isArray(result.items)&&result.items.length){
            if(sightsCache.size>=12)sightsCache.delete(sightsCache.keys().next().value);
            sightsCache.set(end,result.items);
          }
        }
      }
      names=sightsCache.get(end)||[];
    }catch{}
    if(generation!==guideSequence||!section.classList.contains('active'))return;
    // In the absence of a verified photo, show text instead of another city's photo.
    const where=end||destination.zip;
    host.replaceChildren(...(names.length?names.slice(0,3).filter(n=>typeof n==='string').map(name=>makeGuideCard(name,end,name+' in '+end)):
      where?[makeGuideCard('Explore '+where,'Find local attractions','attractions in '+where)]:[]));
    wrap.hidden=jump.hidden=!host.children.length;
  }
  window.addEventListener('james:trip-location',()=>{if(section.classList.contains('active')&&guideTrip?.route)void renderGuide(guideTrip,guideDay);});
  function renderTripWeather(trip,today){
    const panel=document.getElementById('tripWeather'),body=document.getElementById('tripWeatherValues');
    const action=document.getElementById('tripWeatherUpdate'),params=trip&&travelForecastRequest(trip,today);
    panel.hidden=!params;action.onclick=null;action.disabled=false;body.replaceChildren();
    const generation=++weatherSequence;
    if(!params)return;
    async function load(){
      const serial=++weatherRequest;
      const current=()=>generation===weatherSequence&&serial===weatherRequest&&section.classList.contains('active');
      action.disabled=true;body.textContent='Checking destination weather…';
      try{
        const response=await fetch('/api/travel/forecast?'+params,{cache:'no-store'});
        const result=await response.json();
        if(!current())return;
        if(result.status==='outside_forecast_horizon'){
          body.textContent='The forecast isn’t available for this date yet.';return;
        }
        if(!response.ok||!['ready','partial'].includes(result.status)||!tripDate(result.date)||
           result.date<trip.start||result.date>tripEnd(trip)||
           (params.get('date')!=='today'&&result.date!==params.get('date'))){
          body.textContent='No verified destination forecast yet.';return;
        }
        const v=result.values||{},units=result.units||{};
        const weather=v.weather_code;
        const description=weather===0?'Clear':weather<=2&&weather>0?'Partly cloudy':weather===3?'Overcast':
          [45,48].includes(weather)?'Fog':[51,53,55,56,57].includes(weather)?'Drizzle':
          [61,63,65,66,67,80,81,82].includes(weather)?'Rain':
          [71,73,75,77,85,86].includes(weather)?'Snow':[95,96,99].includes(weather)?'Thunderstorms':'';
        const temp=key=>Number.isFinite(v[key])?Math.round(v[key])+(['°F','°C'].includes(units[key])?units[key]:'°'):'';
        const hi=temp('temperature_2m_max'),lo=temp('temperature_2m_min');
        const detail=[description,hi?'High '+hi:'',lo?'Low '+lo:'',
          Number.isFinite(v.precipitation_probability_max)?Math.round(v.precipitation_probability_max)+'% chance of precipitation':''].filter(Boolean).join(' · ');
        if(!detail){body.textContent='No verified destination forecast yet.';return;}
        const place=[result.location?.name,result.location?.region].filter(Boolean).join(', ');
        const source=tag('a','Open-Meteo');source.href='https://open-meteo.com/';source.target='_blank';source.rel='noopener noreferrer';
        const meta=tag('p',[place,displayDate(result.date)].filter(Boolean).join(' · ')+' · ');meta.append(source);
        body.replaceChildren(tag('strong',detail),meta);
      }catch{if(current())body.textContent='Destination weather is unavailable. Try updating.';}
      finally{if(current())action.disabled=false;}
    }
    action.onclick=load;void load();
  }
  let weatherSequence=0,weatherRequest=0;
  function tripLink(trip) {
    const link = tag('a', trip.title + (trip.route ? ' · Driving' : '') + ' · ' + displayDate(trip.start));
    link.href = '#travel/' + trip.id;
    link.className = 'trip-link';
    link.onclick = event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.pushState(null, '', link.hash);
      window.jamesPageNow('travel');
    };
    return link;
  }
  function cover(trip){
    const link=tripLink(trip);link.replaceChildren(tag('strong',trip.title),tag('span',displayDate(trip.start)+(trip.end?' – '+displayDate(trip.end):'')));
    const notes=[];
    for(const stop of trip.drivingLegs ? [] : trip.stops){
      const overnight=stop.match(/overnight\b[^.]{0,75}?\bin ([A-Z][a-z]+(?: [A-Z][a-z]+)*)/);
      const pause=stop.match(/stop in ([A-Z][a-z]+(?: [A-Z][a-z]+)*) for (\d+ hours?)/i);
      if(overnight)notes.push('Overnight in '+overnight[1]);
      if(pause)notes.push(pause[2]+' in '+pause[1]);
    }
    const routeTitle=trip.title.match(/^(.+?)\s+to\s+(.+?)(?:\s+[·–-]\s+driving)?$/i);
    if(trip.drivingLegs){
      const route=tag('span',trip.drivingLegs.map(leg=>leg.label).join(' → '));
      route.className='route-stops';link.append(route);
    } else if(routeTitle && trip.route){
      const stops=[routeTitle[1]];
      for(const stop of trip.stops){
        const city=stop.match(/overnight\b[^.]{0,75}?\bin ([A-Z][a-z]+(?: [A-Z][a-z]+)*)/) || stop.match(/stop in ([A-Z][a-z]+(?: [A-Z][a-z]+)*) for \d+ hours?/i);
        if(city && !stops.includes(city[1]))stops.push(city[1]);
      }
      if(!stops.includes(routeTitle[2]))stops.push(routeTitle[2]);
      const route=tag('span',stops.join('  →  '));route.className='route-stops';link.append(route);
    }
    if(notes.length)link.append(tag('span',notes.slice(0,2).join(' · ')));
    link.append(tag('small','Open itinerary →'));return link;
  }
  function snapshot() {
    return {status:tripsStatus,loadedAt,trips:savedTrips.map(trip=>({
      id:trip.id,title:trip.title,start:trip.start,end:trip.end||null,
      mode:trip.mode||((trip.route||trip.drivingLegs)?'driving':'unspecified'),
      stops:trip.stops.filter(stop=>!/^The original Drive Weather route shows .+ and omits .+\.$/i.test(stop.trim()))
        .map(stop=>stop.replace(/Leave Sunstone, Las Vegas\b/i,'Leave Northwest Las Vegas')),
      directions:tripDirections(trip),
      driveWeather:{savedLink:Boolean(trip.route),connected:false,status:trip.route?'app_share_link_unverified':'not_linked'}
    }))};
  }
  async function loadTrips() {
    if(pendingTrips)return pendingTrips;
    tripsStatus='loading';
    pendingTrips=(async()=>{
      try {
        const {files}=await list();
        if(!Array.isArray(files))throw Error('Invalid file list');
        const results=await Promise.allSettled(files.filter(f=>f.name.endsWith(suffix)).map(async f=>{
          if(cache.has(f.id))return cache.get(f.id);
          const trip=JSON.parse(await (await read(f.id)).text());
          if(!validTrip(trip))throw Error('Invalid saved trip');
          return {...trip,id:f.id};
        }));
        savedTrips=results.filter(r=>r.status==='fulfilled').map(r=>r.value).sort((a,b)=>a.start.localeCompare(b.start));
        cache=new Map(savedTrips.map(trip=>[trip.id,trip]));
        tripsStatus=results.some(r=>r.status==='rejected')?'partial':'ready';
        loadedAt=new Date().toISOString();
        return savedTrips;
      } catch(error) {tripsStatus=savedTrips.length?'stale':'unavailable';throw error;}
      finally {pendingTrips=null;}
    })();
    return pendingTrips;
  }
  window.jamesTripCalendar = {tripsOn, tripLink,snapshot,earliestDate:()=>savedTrips[0]?.start||null,read:async()=>{
    try {await loadTrips();} catch {}
    return snapshot();
  }};
  async function show() {
    const travelOpen = section.classList.contains('active');
    const briefing = document.getElementById('briefing');
    if (!travelOpen && !briefing?.classList.contains('active') &&
        !document.getElementById('appointments')?.classList.contains('active')) return;
    const seq = ++request;
    if (travelOpen && location.hash.startsWith('#trip?')) {
      void renderGuide(null,'');renderTripWeather(null,'');
      const fields = new URLSearchParams(location.hash.slice(5));
      const trip = {title:fields.get('title'), start:fields.get('start'), end:fields.get('end') || '',
        stops:fields.getAll('stop'), route:fields.get('route') || ''};
      for(const [key,name] of [['city','destinationCity'],['state','destinationState'],['zip','destinationZip'],['country','destinationCountry']]){
        const value=fields.get(key);if(value&&value.length<=100&&!/[\x00-\x1f\x7f]/.test(value))trip[name]=value;
      }
      if (!validTrip(trip)) { panel.replaceChildren(tag('p','This trip link is incomplete.')); return; }
      const button = tag('button', 'Save trip');
      button.type = 'button';
      const status = tag('p','');
      button.onclick = async () => {
        button.disabled = true;
        try {
          await save(new File([JSON.stringify(trip)], 'itinerary' + suffix, {type:'application/json',lastModified:0}));
          history.replaceState(null,'','#travel');
          await show();
        } catch { status.textContent = 'James could not save this trip. Try again.'; button.disabled = false; }
      };
      panel.replaceChildren(card(trip), button, status);
      return;
    }
    if (travelOpen){
      void renderGuide(null,'');renderTripWeather(null,'');
      panel.replaceChildren(tag('p','Loading trips…'));
    }
    try {
      const trips = await loadTrips();
      if (seq !== request) return;
      const now = new Date();
      const today = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
      trips.sort((a,b) => a.start.localeCompare(b.start));
      if (tileStatus) {
        const cutoff = shiftAppointmentDate(today,7);
        const active = trips.filter(trip => trip.start <= today && tripEnd(trip) >= today);
        const upcoming = trips.filter(trip => trip.start > today && trip.start <= cutoff);
        const relevant = [...active,...upcoming];
        const first = relevant[0];
        const date = first && new Date(first.start+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'});
        const label = active.length ? 'Traveling now' : first ? 'Upcoming · '+date : 'Your trips';
        tileStatus.textContent = label + (relevant.length > 1 ? ' · +'+(relevant.length-1) : '');
        tileStatus.closest('button').classList.toggle('has-trip',Boolean(first));
      }
      savedTrips = trips;
      cache = new Map(trips.map(trip => [trip.id,trip]));
      document.getElementById('todayTripLinks')?.replaceChildren(...tripsOn(today).map(tripLink));
      renderQuickCalendar();
      renderAppointmentView();
      if (!travelOpen) return;
      panel.replaceChildren();
      const opened=trips.find(trip=>location.hash==='#travel/'+trip.id);
      const view=travelView(trips,today,opened);
      void renderGuide(view.historical||view.guide,today);
      renderTripWeather(view.guide,today);
      if(view.historical)panel.append(card(view.historical));
      for(const {name,items} of view.groups){
        if(items.length)panel.append(tag('h3',name==='Upcoming trips'?'Planned trips':name),...items.map(trip=>trip===opened?card(trip):cover(trip)));
      }
      if(!view.historical&&!view.groups.some(group=>group.items.length)){
        panel.append(tag('p',tripsStatus==='partial'?'Some saved trips could not be loaded.':'No current or planned trips.'));
      }
      if (location.hash.startsWith('#travel/')) document.getElementById('trip-' + location.hash.slice(8))?.scrollIntoView({block:'start'});
    } catch {
      if (seq !== request) return;
      if (tileStatus) {
        tileStatus.textContent = 'Trips unavailable';
        tileStatus.closest('button').classList.remove('has-trip');
      }
      if(travelOpen){void renderGuide(null,'');renderTripWeather(null,'');}
      if (travelOpen) panel.replaceChildren(tag('p','James could not load your trips. Reopen Travel to retry.'));
    }
  }
  function isTravelLink() {
    return location.hash === '#travel' || location.hash.startsWith('#travel/') || location.hash.startsWith('#trip?');
  }
  function launch() {
    if (isTravelLink()) window.jamesPageNow('travel');
  }
  let wasInTravel = section.classList.contains('active');
  window.addEventListener('james:page-changed', () => {
    const inTravel = section.classList.contains('active');
    if (wasInTravel && !inTravel && isTravelLink()) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    wasInTravel = inTravel;
    show();
  });
  window.addEventListener('hashchange', launch);
  window.addEventListener('pageshow', show);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) show(); });
  if (isTravelLink()) setTimeout(launch,0);
  else show();
}
// Explicit legs retain the user's selected corridor independently of narrative
// stops (which may mention canceled or return-only reservations). No arbitrary
// external URLs are accepted. Three waypoints is the mobile-browser limit.
function drivingLegURL(leg) {
  const params = new URLSearchParams({api:'1',origin:leg.origin,
    destination:leg.destination,travelmode:'driving'});
  if (leg.waypoints?.length) params.set('waypoints',leg.waypoints.join('|'));
  return 'https://www.google.com/maps/dir/?' + params;
}
function validDrivingLegs(legs) {
  const text = value => typeof value === 'string' && value.trim().length > 0 &&
    value.length <= 200 && !/[|\x00-\x1f\x7f]/.test(value);
  return Array.isArray(legs) && legs.length > 0 && legs.length <= 20 && legs.every(leg =>
    leg && text(leg.label) && text(leg.origin) && text(leg.destination) &&
    (leg.waypoints === undefined || (Array.isArray(leg.waypoints) &&
      leg.waypoints.length <= 3 && leg.waypoints.every(text))) &&
    drivingLegURL(leg).length <= 2048);
}
// Map each leg separately: mobile Maps URLs support only a limited number of
// waypoints. Keep all saved intermediate stops, including 'via' stops.
function tripDirections(trip) {
  if (trip.drivingLegs !== undefined) {
    if (!validDrivingLegs(trip.drivingLegs)) return [];
    return trip.drivingLegs.map(leg => ({label:leg.label,url:drivingLegURL(leg),
      opens:'Google Maps',basis:'saved explicit route waypoints; Maps recalculates roads, exact route not verified',
      liveTrafficVerified:false}));
  }
  if(!trip.route&&trip.mode!=='driving')return [];
  const title=trip.title.match(/^(.+?)\s+to\s+(.+?)(?:\s+[·–-]\s+driving)?$/i);
  if(!title)return [];
  const points=[title[1]],clean=value=>value.trim().replace(/\.$/,'');
  for(const line of trip.stops){
    for(const match of line.matchAll(/(?:overnight\b[^.]{0,90}?\bin |stop in |continue via )([A-Z][a-z]+(?: [A-Z][a-z]+)*)/g)){
      const city=clean(match[1]);if(points[points.length-1]!==city)points.push(city);
    }
  }
  const destination=trip.stops.find(s=>/^Planned destination:\s*/i.test(s));
  const end=destination?clean(destination.replace(/^Planned destination:\s*/i,'')):trip.destination||title[2];
  if(points[points.length-1]!==end)points.push(end);
  return points.slice(1).map((to,i)=>({label:points[i]+' → '+to,
    url:'https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1',origin:points[i],destination:to,travelmode:'driving'}),
    opens:'Google Maps',basis:'saved itinerary locations; Maps chooses roads',liveTrafficVerified:false}));
}
if (typeof module !== 'undefined') module.exports = {tripDate, validTrip, tripGroup,tripDirections,travelView,travelDestination,travelForecastRequest};

