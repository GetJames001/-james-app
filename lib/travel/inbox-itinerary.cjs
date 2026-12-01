'use strict';
const {createHash}=require('node:crypto');
const {parseAAConfirmation}=require('./aa-confirmation.cjs');
const {extract,validateCandidate}=require('./mail-trip.cjs');
const hash=(...parts)=>createHash('sha256').update(JSON.stringify(['mail-trip-v1',...parts])).digest('hex');
const place=p=>typeof p==='string'?p:p?.name||p?.iataCode;
const confirmed=status=>/^(?:https?:\/\/schema\.org\/)?ReservationConfirmed$/.test(status||'');

function structured(records,at){
 const results=new Map();
 for(const reservation of records){
  if(!confirmed(reservation.reservationStatus)||!reservation.reservationNumber)continue;
  const leg=reservation.reservationFor||{};
  const provider=place(leg.airline||leg.provider||leg.rentalCompany||reservation.provider);
  const origin=place(leg.departureAirport||leg.departureStation||leg.departureStop||reservation.pickupLocation);
  const dest=place(leg.arrivalAirport||leg.arrivalStation||leg.arrivalStop||reservation.dropoffLocation);
  const depart=leg.departureTime||reservation.pickupTime;
  const arrive=leg.arrivalTime||reservation.dropoffTime;
  if(![provider,origin,dest,depart,arrive,reservation.reservationNumber].every(v=>typeof v==='string'&&v.length>0&&v.length<=160))continue;
  if(!/^\d{4}-\d\d-\d\dT/.test(depart)||!/^\d{4}-\d\d-\d\dT/.test(arrive))continue;
  const id=hash(provider.toLowerCase(),reservation.reservationNumber.toUpperCase());
  if(!results.has(id))results.set(id,[]);
  results.get(id).push({origin,dest,depart,arrive,service:leg.flightNumber||leg.trainNumber||leg.busNumber||provider});
 }
 return [...results].map(([id,legs])=>{
  legs.sort((a,b)=>a.depart.localeCompare(b.depart));
  const first=legs[0],last=legs.at(-1);
  return {id,at,values:{start:first.depart.slice(0,10),end:last.arrive.slice(0,10),destination:first.dest,
   flights:legs.map(l=>l.service+' · '+l.origin+' '+l.depart+' → '+l.dest+' '+l.arrive)}};
 });
}

function shuttle(body,airport){
 const latest=body.split(/^(?:From:|On .+ wrote:|-----Original Message-----)/im,1)[0];
 const times=[...latest.matchAll(/\bshuttle (?:will be available|departs|leaves|is scheduled) at (1[0-2]|0?[1-9]):([0-5]\d)\s*(am|pm)\b/gi)];
 if(times.length!==1||/\b(?:cancelled|canceled|instead|possibly|might)\b/i.test(latest))return;
 if(!/shuttle service available to bring you to the office|shuttle from (?:the )?hotel to (?:the )?office/i.test(body)||!/(?:hotel|inn)\b/i.test(body))return;
 const timezone=require('./iata-zones.json')[airport];
 const zone=timezone?new Intl.DateTimeFormat('en-US',{timeZone:timezone,timeZoneName:'longGeneric'}).formatToParts(0).find(p=>p.type==='timeZoneName').value:'local time';
 const [,hour,minute,period]=times[0];
 return 'Hotel to office shuttle · '+hour+':'+minute+' '+period.toUpperCase()+' '+zone;
}

function fromInbox(message){
 if(!message||!message.receivedInbox||typeof message.bodyText!=='string')return [];
 const at=Date.parse(message.receivedDateTime);
 if(!Number.isFinite(at)||/\b(cancelled|canceled|refund|promotion)\b/i.test(message.subject||''))return [];
 const body=message.bodyText;
 const parsed=parseAAConfirmation(body);
 let candidates;
 if(parsed){
  const pickup=shuttle(body,parsed.segments[0].to);
  candidates=[{id:hash('aa',parsed.bookingReference),at,values:{start:parsed.start,end:parsed.end,destination:parsed.destination,title:parsed.title,
   flights:parsed.segments.map(s=>s.date+' · '+s.flight+' · '+s.from+' '+s.departure+' → '+s.to+' '+s.arrival+' (local times)'),...(pickup?{pickup}:{})}}];
 }else{
  candidates=structured(message.reservations||[],at);
  if(!candidates.length){
   const candidate=extract({...message,preview:body});if(candidate)candidates.push(candidate);
  }
 }
 for(const candidate of candidates)validateCandidate(candidate);
 return candidates;
}
module.exports={fromInbox};
