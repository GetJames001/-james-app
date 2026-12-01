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

test('recover two saved inbox messages after a failed run, preserving the first receipt and Oregon',async()=>{
  const {createHash}=require('node:crypto');
  const {recoverSavedPair}=require('../lib/travel/publish-approved-trip.cjs');
  const owner='fixture@example.invalid',ids=['outbound-copy','shuttle-copy'];
  const receipt='james:travel:private-replay:v1:'+createHash('sha256').update(JSON.stringify([owner,ids])).digest('hex');
  const archive=receipt+':saved-messages', recovery=receipt+':saved-recovery';
  const body=['Confirmation code: TEST42','Thursday, December 3, 2026','LAS','Las Vegas','2:09 PM',
    'AA 3015','ORD','Chicago','7:58 PM','Friday, December 4, 2026','ORD','Chicago','3:00 PM',
    'AA 3081','LAS','Las Vegas','5:16 PM'].join('\n');
  const messages=ids.map((id,i)=>({id:'gmail:'+id,receivedInbox:true,receivedDateTime:'2026-11-30T17:00:00Z',
    bodyText:(i?'The shuttle leaves at 7:45 AM. Shuttle from the hotel to the office.\n':'')+body}));
  const evidence=new Map([[receipt,'started']]);
  const oregon='2'.repeat(64);
  const oregonFile=Buffer.from(JSON.stringify({title:'Eugene',start:'2026-11-22'})).toString('base64');
  const files=new Map([[oregon,JSON.stringify({name:'road.james-trip.json'})],['bytes:'+oregon,oregonFile]]);
  let writes=0;
  const args={owner,ids,baseline:new Map(files),command:async([op,key,value,mode])=>{
    if(op==='GET')return evidence.get(key)??null;
    assert.equal(op,'SET');assert.equal(key,recovery);
    if(mode==='NX'&&evidence.has(key))return null;
    if(mode==='XX'&&!evidence.has(key))return null;
    evidence.set(key,value);return 'OK';
  },destination:async([op,...a])=>{
    if(op==='HGETALL')return [...files].flat();
    if(op==='HGET')return files.get(a[1])??null;
    if(op==='HKEYS')return [...files.keys()];
    assert.equal(op,'EVAL');writes++;files.set(a[3],a[5]);files.set('bytes:'+a[3],a[6]);return 1;
  }};
  await assert.rejects(recoverSavedPair(args),/SAVED_PAIR_REQUIRED/);
  evidence.set(archive,JSON.stringify({owner:'other',messages}));
  await assert.rejects(recoverSavedPair(args),/SAVED_PAIR_REQUIRED/);
  evidence.set(archive,JSON.stringify({owner,messages:[messages[0],messages[0]]}));
  await assert.rejects(recoverSavedPair(args),/SAVED_PAIR_REQUIRED/);
  assert.equal(writes,0);assert.equal(evidence.has(recovery),false);
  evidence.set(archive,JSON.stringify({owner,messages}));
  // Simulate a separate interrupted recovery. The write may have landed.
  // An uncertain outcome must block all replays, even when a readback failed.
  const interrupted=new Map(evidence);
  const interruptedFiles=new Map(files);
  let interruptedWrites=0;
  const uncertain={...args,command:async([op,key,value,mode])=>{
    if(op==='GET')return interrupted.get(key)??null;
    if(mode==='NX'&&interrupted.has(key))return null;
    interrupted.set(key,value);return 'OK';
  },destination:async([op,...a])=>{
    if(op==='HGETALL')return [...interruptedFiles].flat();
    if(op==='HGET')return interruptedFiles.get(a[1])??null;
    if(op==='HKEYS')return [...interruptedFiles.keys()];
    assert.equal(op,'EVAL');interruptedWrites++;
    interruptedFiles.set(a[3],a[5]);interruptedFiles.set('bytes:'+a[3],a[6]);
    throw Error('lost acknowledgement');
  }};
  await assert.rejects(recoverSavedPair(uncertain),/lost acknowledgement/);
  assert.equal(await recoverSavedPair(uncertain),'already_claimed');
  assert.equal(interruptedWrites,1);assert.equal(interrupted.get(recovery),'started');
  assert.equal(interrupted.get(receipt),'started');
  const results=await Promise.all([recoverSavedPair(args),recoverSavedPair(args)]);
  assert.deepEqual(results.sort(),['already_claimed','published_and_verified']);
  assert.equal(writes,1);assert.equal(files.size,4);
  assert.equal(files.get('bytes:'+oregon),oregonFile);
  const chicago=[...files.keys()].find(k=>k.startsWith('bytes:')&&k!=='bytes:'+oregon);
  const trip=JSON.parse(Buffer.from(files.get(chicago),'base64'));
  assert.equal(trip.stops.filter(s=>/AA 30(?:15|81)/.test(s)).length,2);
  assert.ok(trip.stops.some(s=>/Hotel to office shuttle · 7:45 AM Central Time/.test(s)));
  assert.ok(trip.stops.every(s=>!/airport pickup/i.test(s)));
  assert.equal(evidence.get(receipt),'started');assert.equal(evidence.get(recovery),'verified');
});
