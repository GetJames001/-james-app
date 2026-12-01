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
 const candidates=[];
 for(const messageId of ids){
  const response=await read({messageId,travel:true});
  if(!response.connected||response.message?.id!=='gmail:'+messageId)throw Error('MESSAGE_UNAVAILABLE');
  const parsed=fromInbox(response.message);
  if(parsed.length!==1)throw Error('REVIEW_REQUIRED');
  candidates.push(parsed[0]);
 }
 const [first,second]=candidates;
 if(first.id!==second.id)throw Error('REVIEW_REQUIRED');
 for(const key of Object.keys(first.values)){
  if(Object.hasOwn(second.values,key)&&!isDeepStrictEqual(first.values[key],second.values[key]))throw Error('REVIEW_REQUIRED');
 }
 const candidate={id:first.id,at:Math.max(first.at,second.at),values:{...first.values,...second.values}};
 const result=await store.upsert(owner,candidate);
 await command(['SET',receipt,result,'XX']);
 return result;
}
module.exports={approvedPair,runOnce};
