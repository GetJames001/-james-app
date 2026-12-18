'use strict';
const {randomBytes}=require('node:crypto');
const {requireAuth,privateNoStore}=require('../auth.js');
const host=require('../intelligent-crm/hosted-workflow.cjs');
const crm=require('./intelligent-crm.js');
const paths=route=>route===''||route==='index.html'||route==='crm'||route==='crm/debrief'||/^crm\/(?:visit|email)\/[a-f0-9-]{36}(?:\/attachment\/[0-3])?$/.test(route);
// Delay every response until the isolated state has been atomically committed.
function buffered(){
 const headers=new Map();let code=200,body,finished=false;
 const b={setHeader:(k,v)=>headers.set(k,v),status:n=>{code=n;return b;},send:v=>{body=v;finished=true;return b;},json:v=>{headers.set('Content-Type','application/json; charset=utf-8');body=JSON.stringify(v);finished=true;return b;},end:v=>{body=v;finished=true;return b;},
 flush(res){if(!finished)throw Error('INCOMPLETE_RESPONSE');for(const [k,v] of headers)res.setHeader(k,v);return body===undefined?res.status(code).end():res.status(code).send(body);}};
 return b;
}
async function handler(req,res,route){
 privateNoStore(res);
 if(!host.allowedHost(req)||!paths(route))return res.status(404).json({ok:false,error:'NOT_FOUND'});
 if(!['GET','HEAD','POST'].includes(req.method))return res.status(405).end();
 if(!requireAuth(req,res,{csrf:req.method==='POST',redirectToLogin:req.method!=='POST'}))return;
 if(req.method==='POST'&&req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body)){
  // Vercel's urlencoded parser supplies a shallow object; reject ambiguous
  // duplicate fields and non-text values before reusing the approved handler.
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||'')||Object.values(req.body).some(v=>typeof v!=='string'))return res.status(400).send('Invalid request');
  req.body=new URLSearchParams(req.body).toString();
 }
 try{
  const b=await host.withState(host.kvCommand,process.env.JAMES_SESSION_SECRET,async service=>{
   const out=buffered();
   if(route===''||route==='index.html'){
    if(req.method==='POST')return out.status(405).end();
    const nonce=randomBytes(18).toString('base64'),{css,brand}=require('../intelligent-crm/presentation.cjs');
    out.setHeader('Content-Type','text/html; charset=utf-8');out.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    out.setHeader('Content-Security-Policy',`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
    const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James · Daily Briefing</title><style nonce="${nonce}">${css} body{background:#09233c;color:#f8f4eb}main{max-width:680px;margin:auto;padding:24px} a{color:#f6d891}li{margin:12px 0}</style><body><header>${brand()}</header><main><p>Private fictional QA · ${service.liveVisitId?'Authorized self-email only · No live CRM writes':'No email delivered or live CRM writes'}</p><article class="card"><h3>Your Daily Briefing</h3></article></main></body></html>`;
    if(req.method==='HEAD')out.status(200).end();else out.status(200).send(crm.injectBriefing(page,req,service,nonce));
    return out;
   }
   await crm.handler(req,out,route,service);return out;
  },Date.now,require('../intelligent-crm/live-visit-outlook.cjs').runtime());
  return b.flush(res);
 }catch(e){
  // No success response on storage write failure. All effects here were fictional,
  // and the atomic CAS prevents stale concurrent copies from overwriting progress.
  const conflict=e.message==='QA_CONCURRENT_CHANGE';res.setHeader('Content-Type','text/html; charset=utf-8');
  return res.status(conflict?409:503).send('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James</title><body style="background:#09233c;color:#f8f4eb;font:18px system-ui;padding:28px"><h2>Check saved progress</h2><p>'+ (conflict?'Another tab saved progress first. Reopen the visit to continue.':'The private QA storage could not be verified. Check saved progress and email status before continuing.')+'</p><a style="color:#f6d891" href="/crm">Return to My CRM</a></body></html>');
 }
}
module.exports={handler,paths,buffered};
