'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const feed=require('../lib/routes/lifestyle-feed');
const auth=require('../lib/auth');
const neutral={destination:null,cover:null,items:[]};
const place=(name,admin1,zip,country='US')=>({name,admin1,postcodes:[zip],country_code:country});
function postal(...results){
 const calls=[];
 return {calls,fetch:async(url,opts)=>{
  calls.push(url);
  assert.equal(url.origin,'https://geocoding-api.open-meteo.com');
  assert.equal(opts.redirect,'error');assert.ok(opts.signal);
  return {ok:true,json:async()=>({results})};
 }};
}
test('curated photos are genuine separate landmarks with complete source and credit links',async()=>{
 const chi=await feed.travelDestination('Chicago, IL');
 const la=await feed.travelDestination('L.A., California');
 assert.equal(chi.destination,'Chicago, Illinois');
 assert.equal(la.destination,'Los Angeles, California');
 assert.match(chi.cover.title,/Adler Planetarium/);
 assert.deepEqual(chi.items.map(x=>x.title),['Millennium Park','Art Institute of Chicago','Chicago Riverwalk']);
 assert.deepEqual(la.items.map(x=>x.title),['Griffith Observatory','Los Angeles Union Station']);
 const images=[chi.cover,...chi.items,la.cover,...la.items];
 assert.equal(new Set(images.map(x=>x.imageUrl)).size,7);
 for(const x of images){
  assert.equal(new URL(x.imageUrl).origin,'https://thumb.wikimedia.org');
  assert.equal(new URL(x.sourceUrl).origin,'https://commons.wikimedia.org');
  assert.match(new URL(x.sourceUrl).pathname,/^\/wiki\/File:/);
  assert.match(x.license,/^CC BY(?:-SA)? [24]\.0$/);
  assert.equal(new URL(x.licenseUrl).origin,'https://creativecommons.org');
  assert.ok(x.credit.length);
 }
});
test('unknown and similar place names have no stock or mismatched images',async()=>{
 for(const city of ['Eugene, OR','Chicago, Kansas','Los Angeles, Oregon','West Los Angeles','Chicago Springs','Hollywood, FL']){
  assert.deepEqual(await feed.travelDestination(city),neutral);
 }
});
test('exact unambiguous ZIP highlights only its own US municipality',async()=>{
 const chi=place('Chicago','Illinois','60601'),p=postal(chi,chi);
 assert.equal((await feed.travelDestination(undefined,'60601',p.fetch)).destination,'Chicago, Illinois');
 assert.equal(p.calls.length,1);
 assert.equal(p.calls[0].searchParams.get('name'),'60601');
 assert.equal(p.calls[0].searchParams.get('countryCode'),'US');
 assert.deepEqual([...p.calls[0].searchParams.keys()],['name','countryCode','count','format']);
 let l=postal(place('Los Angeles','California','90012'));
 assert.equal((await feed.travelDestination('LA','90012',l.fetch)).destination,'Los Angeles, California');
});
test('provider errors, ambiguous postal codes and mismatched city or country fail closed',async()=>{
 const chi=place('Chicago','Illinois','60601');
 for(const [city,zip,rows] of [
  ['Los Angeles','60601',[chi]],[undefined,'60601',[chi,place('Other city','Illinois','60601')]],
  [undefined,'60611',[chi]],[undefined,'60601',[place('Chicago','Illinois','60601','CA')]],
  [undefined,'90210',[place('Beverly Hills','California','90210')]],['Chicago','00000',[]]
 ])assert.deepEqual(await feed.travelDestination(city,zip,postal(...rows).fetch),neutral);
 assert.deepEqual(await feed.travelDestination(undefined,'60601',async()=>{throw new Error('offline');}),neutral);
});
test('private feed protects lookup and preserves legacy sights result',async t=>{
 const oldFetch=global.fetch,secret=process.env.JAMES_SESSION_SECRET,email=process.env.JAMES_AUTH_EMAIL;
 process.env.JAMES_SESSION_SECRET='fictional-unit-test-secret-for-travel-photos';process.env.JAMES_AUTH_EMAIL='fixture@example.com';
 t.after(()=>{
  global.fetch=oldFetch;
  if(secret===undefined)delete process.env.JAMES_SESSION_SECRET;else process.env.JAMES_SESSION_SECRET=secret;
  if(email===undefined)delete process.env.JAMES_AUTH_EMAIL;else process.env.JAMES_AUTH_EMAIL=email;
 });
 const token=auth.SESSION_COOKIE+'='+auth.createSessionToken(process.env.JAMES_AUTH_EMAIL);
 const run=async(query,signed=true)=>{
  const res={headers:{},code:200,status(n){this.code=n;return this;},end(){return this;},json(value){this.value=value;return this;},setHeader(k,v){this.headers[k]=v;}};
  await feed({method:'GET',query,headers:{host:'www.getjames.ai',cookie:signed?token:''}},res);return res;
 };
 let external=0;
 global.fetch=async url=>{external++;assert.equal(new URL(url).origin,'https://en.wikivoyage.org');return {ok:true,json:async()=>({query:{pages:[{revisions:[{slots:{main:{content:'{{see | name=Central Library | phone=}}'}}}]}]}})};};
 assert.equal((await run({source:'travel-destination',zip:'60601'},false)).code,401);
 for(const invalid of [{city:['Chicago']},{zip:'60601-2000'},{zip:['60601']},{city:'Chicago\nIL'},{}]){
  assert.equal((await run({source:'travel-destination',...invalid})).code,400);
 }
 const result=await run({source:'travel-destination',city:'Chicago'});
 assert.match(result.headers['Cache-Control'],/private, no-store/);
 assert.equal(result.value.destination,'Chicago, Illinois');assert.equal(external,0);
 assert.deepEqual((await run({source:'sights',city:'Fixtureville'})).value,{items:['Central Library']});
 assert.equal(external,1);
});
