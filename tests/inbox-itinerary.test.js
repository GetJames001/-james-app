'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fromInbox}=require('../lib/travel/inbox-itinerary.cjs');
const {reservations}=require('../lib/travel/reservation-markup.cjs');
const mail={receivedInbox:true,receivedDateTime:'2026-11-30T17:00:00Z',bodyText:'Ticket issued',subject:'Your travel documents'};
for(const [mode,from,to] of [['Train','departureStation','arrivalStation'],['Bus','departureStop','arrivalStop'],['Flight','departureAirport','arrivalAirport']]){
 test(mode+' reservation is captured without pinning a sender or route',()=>{
  const data={'@type':mode+'Reservation',reservationStatus:'https://schema.org/ReservationConfirmed',reservationNumber:'EXAMPLE',reservationFor:{provider:{name:'Example'},[from]:{name:'North'},[to]:{name:'South'},departureTime:'2027-01-02T10:00:00Z',arrivalTime:'2027-01-02T11:00:00Z'}};
  const html='<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
  const records=reservations({mimeType:'text/html',body:{data:Buffer.from(html).toString('base64url')}});
  assert.equal(fromInbox({...mail,reservations:records})[0].values.destination,'South');
  assert.deepEqual(fromInbox({...mail,reservations:records,receivedInbox:false}),[]);
  assert.deepEqual(fromInbox({...mail,reservations:[{...data,reservationStatus:'ReservationCancelled'}]}),[]);
 });
}
test('car rental confirmation keeps explicit pickup and drop-off locations',()=>{
 const reservation={'@type':'RentalCarReservation',reservationStatus:'ReservationConfirmed',reservationNumber:'CAR123',provider:{name:'Rental Co'},pickupLocation:{name:'North'},dropoffLocation:{name:'South'},pickupTime:'2027-01-02T10:00:00Z',dropoffTime:'2027-01-03T10:00:00Z'};
 assert.match(fromInbox({...mail,reservations:[reservation]})[0].values.flights[0],/North.*South/);
});
