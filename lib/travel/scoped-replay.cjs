'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {fromInbox}=require('./inbox-itinerary.cjs');
const {createStore}=require('./mail-trip-store.cjs');
const digest=value=>createHash('sha256').update(value).digest('hex');
const approvedDigest='5d9bc3c70979bb03c4248241547d2324a42c57ae0d86f94a8c5e40a73590ae2b';

function approvedPair(env,host){
 const ids=(env.JAMES_TRAVEL_QA_MESSAGE_PAIR||'').split(',');
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!=='prj_xV5D6jff7kSCiL5UYDpO88J7NefH'||
    env.VERCEL_GIT_COMMIT_REF!=='qa/private-itinerary-capture'||
    host!=='james-isolated-qa-1bd8f93-git-qa-private-itin-2c6f57-james-cb7a.vercel.app'||
    env.VERCEL_BRANCH_URL!==host||env.KV_REST_API_URL!=='https://integral-chimp-236869.upstash.io'||
    digest(ids.join(','))!==approvedDigest)return null;
 return ids;
}

async function runOnce({ids,owner,command,read=require('../google/gmail-mail.js').createReader(),store=createStore({command,environment:'preview'})}){
 const receipt='james:travel:private-replay:v1:'+digest(JSON.stringify([owner,ids]));
 const claimed=await command(['SET',receipt,'started','NX']);
 if(claimed===null)return 'already_claimed';
 if(claimed!=='OK')throw Error('CLAIM_UNAVAILABLE');
 const candidate=await parsePair(ids,read);
 const result=await store.upsert(owner,candidate);
 await command(['SET',receipt,result,'XX']);
 return result;
}

async function parsePair(ids,read){
 if(ids.length!==2||ids[0]===ids[1])throw Error('INVALID_PAIR');
 const candidates=[];
 for(const [index,messageId] of ids.entries()){
  // Use only local labels in logs. Provider errors can contain mailbox data.
  const fail=stage=>Object.assign(new Error('REVIEW_REQUIRED'),{travelStage:stage,messageNumber:index+1});
  let response;
  try{response=await read({messageId,travel:true});}catch{throw fail('message_read');}
  if(!response?.connected||response.message?.id!=='gmail:'+messageId)throw fail('message_identity');
  if(!response.message.receivedInbox)throw fail('inbox_eligibility');
  let parsed;
  try{parsed=fromInbox(response.message);}catch{throw fail('itinerary_validation');}
  if(parsed.length!==1)throw fail('itinerary_match');
  candidates.push(parsed[0]);
 }
 const [first,second]=candidates;
 if(first.id!==second.id)throw Error('REVIEW_REQUIRED');
 for(const key of Object.keys(first.values)){
  if(Object.hasOwn(second.values,key)&&!isDeepStrictEqual(first.values[key],second.values[key]))throw Error('REVIEW_REQUIRED');
 }
 return {id:first.id,at:Math.max(first.at,second.at),values:{...first.values,...second.values}};
}

module.exports={approvedPair,runOnce,parsePair};
