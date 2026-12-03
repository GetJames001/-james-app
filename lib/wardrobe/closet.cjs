'use strict';

const crypto = require('node:crypto');
const {bridgeKeys} = require('./signing-key.cjs');

async function readCloset({env=process.env, fetchImpl=fetch}={}) {
  const {createReadRequest} = await import('./read-bridge.mjs');
  const keys = bridgeKeys(env.JAMES_WARDROBE_BRIDGE_SECRET);
  const request = await createReadRequest({
    siteOrigin:'https://aaru-working-review.aglow-ox-8353.chatgpt.site',
    path:'/api/rue/wardrobe', owner:'james-single-owner-v1',
    serviceToken:env.JAMES_WARDROBE_SERVICE_TOKEN,
    issuedAt:Date.now(), nonce:crypto.randomBytes(16).toString('hex'),
    sign:bytes=>crypto.sign(null,bytes,keys.privateKey)
  });
  const response = await fetchImpl(request,{signal:AbortSignal.timeout(5500),redirect:'error'});
  if (!response.ok || !response.body) throw Error('WARDROBE_UNAVAILABLE');
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>24*1024*1024){await reader.cancel();throw Error('WARDROBE_UNAVAILABLE');}
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const rows=data.snapshot?.items;
  if(!Array.isArray(rows)||rows.length>1000)throw Error('WARDROBE_UNAVAILABLE');
  return rows.map(row=>{
    if(typeof row?.name!=='string'||!row.name.trim())throw Error('WARDROBE_UNAVAILABLE');
    const item={name:row.name.trim().slice(0,160)};
    for(const key of ['category','color','availability']){
      if(typeof row[key]==='string')item[key]=row[key].slice(0,100);
    }
    return item;
  });
}

module.exports={readCloset};
