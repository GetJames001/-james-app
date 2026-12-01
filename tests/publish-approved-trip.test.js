const {test} = require('node:test');
const assert = require('node:assert/strict');
const {publish} = require('../lib/travel/publish-approved-trip.cjs');
const {render} = require('../lib/travel/mail-trip.cjs');

test('publish waits for completion, then verifies one saved trip and preserves Oregon on repeat', async () => {
  const id = '1'.repeat(64), oregon = '2'.repeat(64);
  const values = {destination:'ORD', start:'2026-12-03', end:'2026-12-04', flights:['AA 3015','AA 3081'],
    pickup:'Hotel to office shuttle · 7:45 AM Central Time'};
  const fields = Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{at:1,value}]));
  const bytes = trip=>Buffer.from(JSON.stringify(trip)).toString('base64');
  const sourceRows = [id,JSON.stringify({id,name:'qa.james-trip.json',mailTrip:{bookingId:id,fields}}),'bytes:'+id,bytes(render(values))];
  const before = bytes({title:'Las Vegas to Eugene',start:'2026-11-22',stops:['Eugene']});
  const dest = new Map([[oregon,JSON.stringify({name:'road.james-trip.json'})],['bytes:'+oregon,before]]);
  let receipt = null;
  const args = {ids:['first','second'],owner:'example@test.invalid',source:async ([op])=>op==='GET'?receipt:op==='HGETALL'?sourceRows:sourceRows[3],
    destination:async ([op,...a])=>{
      if(op==='HGETALL')return [...dest].flat();
      if(op==='HGET')return dest.get(a[1])??null;
      if(op==='HKEYS')return [...dest.keys()];
      assert.equal(op,'EVAL');dest.set(a[3],a[5]);dest.set('bytes:'+a[3],a[6]);return 1;
    }};
  await assert.rejects(publish(args),/COMPLETED_RUN_REQUIRED/);
  receipt='updated';
  await publish(args);await publish(args);
  assert.equal(dest.size,4);assert.equal(dest.get('bytes:'+oregon),before);
});
