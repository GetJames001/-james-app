'use strict';

const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {approvedPair,parsePair} = require('./scoped-replay.cjs');
const {createStore} = require('./mail-trip-store.cjs');
const {render, validateCandidate} = require('./mail-trip.cjs');
const digest = value => createHash('sha256').update(value).digest('hex');

async function publish({ids, owner, source, destination, baseline}) {
  const key = 'james:files:v1:preview:' + digest(owner);
  const receipt = 'james:travel:private-replay:v1:' + digest(JSON.stringify([owner, ids]));
  if (!['created','updated','unchanged'].includes(await source(['GET',receipt]))) throw Error('COMPLETED_RUN_REQUIRED');
  const document = await source(['HGETALL',key]);
  const trips = [];
  for (let i = 0; i < document.length; i += 2) {
    if (!/^[a-f0-9]{64}$/.test(document[i])) continue;
    const meta = JSON.parse(document[i+1]);
    if (meta.name?.endsWith('.james-trip.json')) trips.push(meta);
  }
  if (trips.length !== 1 || !trips[0].mailTrip) throw Error('SOURCE_REVIEW_REQUIRED');
  const {bookingId,fields} = trips[0].mailTrip;
  const values = Object.fromEntries(Object.entries(fields).map(([name,field]) => [name,field.value]));
  const candidate = {id:bookingId, at:Math.max(...Object.values(fields).map(field=>field.at)), values};
  const expected = acceptedTrip(candidate);
  const bytes = await source(['HGET',key,'bytes:'+trips[0].id]);
  if (!isDeepStrictEqual(expected,JSON.parse(Buffer.from(bytes,'base64')))) throw Error('SOURCE_REVIEW_REQUIRED');
  await saveVerified({key,owner,candidate,expected,destination,baseline});
}

function acceptedTrip(candidate) {
  const {values}=candidate;
  validateCandidate(candidate);
  // Acceptance criteria for this one-off transfer, never a rule for recognizing travel.
  if (values.start !== '2026-12-03' || values.end !== '2026-12-04' || values.destination !== 'ORD' ||
      values.flights?.length !== 2 || !/\bAA 3015\b/.test(values.flights[0]) || !/\bAA 3081\b/.test(values.flights[1]) ||
      !/^Hotel to office shuttle · 7:45 AM Central Time$/i.test(values.pickup || '') || values.hotel) throw Error('SOURCE_REVIEW_REQUIRED');
  return render(values);
}

async function saveVerified({key,owner,candidate,expected,destination,baseline}) {
  const {id:bookingId,values}=candidate;
  // Capture a single atomic baseline and stop if a possibly matching trip needs review.
  async function snapshot() {
    const rows = await destination(['HGETALL',key]);
    return new Map(Array.from({length: rows.length/2}, (_,i)=>rows.slice(i*2,i*2+2)));
  }
  function matches(rows) {
    const ids = [];
    for (const [id, raw] of rows) {
      if (!/^[a-f0-9]{64}$/.test(id)) continue;
      const meta = JSON.parse(raw);
      if (!meta.name?.endsWith('.james-trip.json')) continue;
      const trip = JSON.parse(Buffer.from(rows.get('bytes:'+id),'base64'));
      if (meta.mailTrip?.bookingId === bookingId || id === bookingId ||
          (trip.start <= values.end && (trip.end || trip.start) >= values.start &&
           /Chicago|\bORD\b|AA 3015|AA 3081/i.test(JSON.stringify(trip)))) ids.push(id);
    }
    return ids;
  }
  const before = await snapshot();
  if (baseline && !isDeepStrictEqual(before, baseline)) throw Error('BASELINE_CHANGED');
  if (!before.size) throw Error('EVERYDAY_BASELINE_REQUIRED');
  const prior = matches(before);
  if (prior.length > 1 || (prior.length && prior[0] !== bookingId &&
      JSON.parse(before.get(prior[0])).mailTrip?.bookingId !== bookingId)) throw Error('DESTINATION_REVIEW_REQUIRED');
  await createStore({command:destination,environment:'preview'}).upsert(owner,candidate);
  const after = await snapshot(), saved = matches(after);
  if (saved.length !== 1 || !isDeepStrictEqual(expected,JSON.parse(Buffer.from(after.get('bytes:'+saved[0]),'base64')))) throw Error('READBACK_FAILED');
  for (const rows of [before, after]) { rows.delete(saved[0]); rows.delete('bytes:'+saved[0]); }
  if (!isDeepStrictEqual(before,after)) throw Error('BASELINE_CHANGED');
}

// Read only the owner-bound archive of the two approved messages. This path
// never opens Gmail, resets a claim, or accepts messages from the HTTP request.
async function recoverSavedPair({ids,owner,command,destination,baseline}) {
  const receipt='james:travel:private-replay:v1:'+digest(JSON.stringify([owner,ids]));
  const original=await command(['GET',receipt]);
  if (['created','updated','unchanged'].includes(original)) {
    await publish({ids,owner,source:command,destination,baseline});
    return 'published_and_verified';
  }
  if(original!=='started')throw Error('ORIGINAL_CLAIM_REQUIRED');
  const archive=await command(['GET',receipt+':saved-messages']);
  if(typeof archive!=='string'||Buffer.byteLength(archive)>512*1024)throw Error('SAVED_PAIR_REQUIRED');
  const saved=JSON.parse(archive);
  if(saved.owner!==owner||!Array.isArray(saved.messages)||saved.messages.length!==2||
     !saved.messages.every((message,i)=>message?.id==='gmail:'+ids[i]))throw Error('SAVED_PAIR_REQUIRED');
  const candidate=await parsePair(ids,async({messageId})=>({
    connected:true,message:saved.messages.find(message=>message.id==='gmail:'+messageId)
  }));
  const expected=acceptedTrip(candidate);
  const recovery=receipt+':saved-recovery';
  const claim=await command(['SET',recovery,'started','NX']);
  if(claim===null)return 'already_claimed';
  if(claim!=='OK')throw Error('CLAIM_UNAVAILABLE');
  const key='james:files:v1:preview:'+digest(owner);
  await saveVerified({key,owner,candidate,expected,destination,baseline});
  if(await command(['SET',recovery,'verified','XX'])!=='OK')throw Error('RECOVERY_RECEIPT_UNAVAILABLE');
  return 'published_and_verified';
}

async function captureAndPublish({env, host, ids, owner, command,
  capture = require('./scoped-replay.cjs').runOnce}) {
  const pair = approvedPair(env, host);
  const everydayUrl = 'https://helped-stag-179987.upstash.io';
  if (!pair || !isDeepStrictEqual(pair, ids) || !owner ||
      (env.JAMES_TRAVEL_EVERYDAY_KV_URL && new URL(env.JAMES_TRAVEL_EVERYDAY_KV_URL).origin !== everydayUrl) ||
      everydayUrl === new URL(env.KV_REST_API_URL).origin) {
    throw Error('PREVIEW_CONFIGURATION_REQUIRED');
  }
  if (!env.JAMES_TRAVEL_EVERYDAY_ACL_PASSWORD) throw Error('EVERYDAY_CREDENTIAL_MISSING');
  const Redis = require('ioredis');
  const hostName = new URL(everydayUrl).hostname;
  const redis = new Redis({
    host:hostName, port:6379, tls:{servername:hostName},
    username:'james-travel-once', password:env.JAMES_TRAVEL_EVERYDAY_ACL_PASSWORD,
    lazyConnect:true, enableReadyCheck:false, disableClientInfo:true,
    connectTimeout:7000, commandTimeout:10000, retryStrategy:()=>null,
    maxRetriesPerRequest:0, autoResendUnfulfilledCommands:false
  });
  redis.on('error',()=>{});
  const destination = ([op,...args]) => redis.call(op,...args);
  try {
    await redis.connect();
    const key = 'james:files:v1:preview:' + digest(owner);
    const rows = await destination(['HGETALL', key]);
    if (!Array.isArray(rows) || !rows.length || rows.length % 2) throw Error('EVERYDAY_BASELINE_REQUIRED');
    const baseline = new Map(Array.from({length:rows.length / 2}, (_,i)=>rows.slice(i*2,i*2+2)));
    if(env.JAMES_TRAVEL_QA_SAVED_RECOVERY==='true'){
      return await recoverSavedPair({ids,owner,command,destination,baseline});
    }
    const result = await capture({ids,owner,command});
    if (!['created','updated','unchanged'].includes(result)) return result;
    await publish({ids,owner,source:command,destination,baseline});
    return 'published_and_verified';
  } finally {
    redis.disconnect();
  }
}

module.exports = {publish, captureAndPublish, recoverSavedPair};
