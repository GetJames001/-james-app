'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {readCloset}=require('../lib/wardrobe/closet.cjs');
const env={JAMES_WARDROBE_BRIDGE_SECRET:'test-only'.repeat(5),JAMES_WARDROBE_SERVICE_TOKEN:'test'};
test('signed closet read returns clothing fields only',async()=>{
  const items=await readCloset({env,fetchImpl:async request=>{
    assert.equal(request.method,'GET');assert.equal(new URL(request.url).searchParams.get('resource'),'/api/rue/wardrobe');
    assert.ok(request.headers.get('X-James-Signature'));
    return Response.json({snapshot:{items:[{name:'Fixture shirt',color:'Blue',photo:'private',id:'private'}]}});
  }});
  assert.deepEqual(items,[{name:'Fixture shirt',color:'Blue'}]);
});
test('empty closet and unavailable connection are distinct',async()=>{
  assert.deepEqual(await readCloset({env,fetchImpl:()=>Response.json({snapshot:{items:[]}})}),[]);
  for(const result of [new Response(null,{status:401}),Response.json({}),Response.json({snapshot:{items:[{}]}})])
    await assert.rejects(readCloset({env,fetchImpl:()=>result}),/WARDROBE_UNAVAILABLE/);
});
