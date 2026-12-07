const test = require('node:test');
const assert = require('node:assert/strict');
const {tripDate, tripGroup, validTrip, travelView} = require('../travel');
const trip = {title:'Train trip', start:'2026-12-01', end:'2026-12-03', stops:['Station']};
test('groups trips by inclusive local calendar dates and handles an open end', () => {
  for (const [day, group] of [['2026-11-30','Upcoming trips'],['2026-12-01','Current trips'],
    ['2026-12-03','Current trips'],['2026-12-04','Past trips']]) assert.equal(tripGroup(trip,day),group);
  assert.equal(tripGroup({...trip,end:''},'2026-12-01'),'Current trips');
  assert.equal(tripGroup({...trip,end:''},'2026-12-02'),'Past trips');
});
test('live trip list excludes history by default and past deep links keep history readable', () => {
  const earlier={...trip,start:'2026-11-01',end:'2026-11-02'};
  const tomorrow={...trip,start:'2026-12-05',end:'2026-12-08'};
  const today={...trip,start:'2026-12-04',end:'2026-12-04'};
  const trips=[earlier,trip,today,tomorrow],date='2026-12-04';
  const live=travelView(trips,date);
  assert.deepEqual(live.groups.map(x=>x.items),[[today],[tomorrow]]);
  assert.equal(live.guide,today);
  assert.equal(travelView([earlier,trip],date).guide,null);
  const historical=travelView(trips,date,trip);
  assert.deepEqual(historical.groups,[]);
  assert.equal(historical.historical,trip);
  assert.equal(historical.guide,null);
});
test('rejects invalid dates, reversed ranges and unrelated route links', () => {
  assert.equal(validTrip(trip),true);
  assert.equal(tripDate('2026-02-29'),false);
  assert.equal(validTrip({...trip,end:'2026-11-30'}),false);
  assert.equal(validTrip({...trip,route:'https://example.org/download?data=x'}),false);
});
