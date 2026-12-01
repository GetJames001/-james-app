'use strict';

const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {approvedPair} = require('./scoped-replay.cjs');
const {createStore} = require('./mail-trip-store.cjs');
const {render, validateCandidate} = require('./mail-trip.cjs');
const digest = value => createHash('sha256').update(value).digest('hex');

function client(url, token) {
  const endpoint = new URL(url);
  if (!token || endpoint.protocol !== 'https:' || endpoint.href !== endpoint.origin + '/' ||
      !endpoint.hostname.endsWith('.upstash.io')) throw Error('INVALID_STORAGE_CONFIGURATION');
  return async parts => {
    const response = await fetch(endpoint, {method:'POST', redirect:'error', signal:AbortSignal.timeout(7000),
      headers:{authorization:'Bearer ' + token, 'content-type':'application/json'}, body:JSON.stringify(parts)});
    if (!response.ok) throw Error('STORAGE_UNAVAILABLE');
    const data = await response.json();
    if (data.error || !Object.hasOwn(data,'result')) throw Error('STORAGE_UNAVAILABLE');
    return data.result;
  };
}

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
  validateCandidate(candidate);
  // Acceptance criteria for this one-off transfer, never a rule for recognizing travel.
  if (values.start !== '2026-12-03' || values.end !== '2026-12-04' || values.destination !== 'ORD' ||
      values.flights?.length !== 2 || !/\bAA 3015\b/.test(values.flights[0]) || !/\bAA 3081\b/.test(values.flights[1]) ||
      !/^Hotel to office shuttle · 7:45 AM Central Time$/i.test(values.pickup || '') || values.hotel) throw Error('SOURCE_REVIEW_REQUIRED');
  const expected = render(values);
  const bytes = await source(['HGET',key,'bytes:'+trips[0].id]);
  if (!isDeepStrictEqual(expected,JSON.parse(Buffer.from(bytes,'base64')))) throw Error('SOURCE_REVIEW_REQUIRED');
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

async function captureAndPublish({env, host, ids, owner, command,
  capture = require('./scoped-replay.cjs').runOnce}) {
  const pair = approvedPair(env, host);
  const everydayUrl = 'https://helped-stag-179987.upstash.io';
  if (!pair || !isDeepStrictEqual(pair, ids) || !owner ||
      (env.JAMES_TRAVEL_EVERYDAY_KV_URL && new URL(env.JAMES_TRAVEL_EVERYDAY_KV_URL).origin !== everydayUrl) ||
      everydayUrl === new URL(env.KV_REST_API_URL).origin) {
    throw Error('PREVIEW_CONFIGURATION_REQUIRED');
  }
  const destination = client(everydayUrl, env.JAMES_TRAVEL_EVERYDAY_KV_TOKEN);
  const key = 'james:files:v1:preview:' + digest(owner);
  const rows = await destination(['HGETALL', key]);
  if (!Array.isArray(rows) || !rows.length || rows.length % 2) throw Error('EVERYDAY_BASELINE_REQUIRED');
  const baseline = new Map(Array.from({length:rows.length / 2}, (_,i)=>rows.slice(i*2,i*2+2)));
  const result = await capture({ids,owner,command});
  if (!['created','updated','unchanged'].includes(result)) return result;
  await publish({ids,owner,source:command,destination,baseline});
  return 'published_and_verified';
}

module.exports = {publish, captureAndPublish};
