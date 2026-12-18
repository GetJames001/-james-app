'use strict';
// Branch-only authenticated fictional integration. CRM and ordinary mail are
// simulated; a separately enabled, exact self-email may use Outlook only after
// a durable snapshot checkpoint and an independent provider claim journal.
const {createHmac}=require('node:crypto');
const {gzipSync,gunzipSync}=require('node:zlib');
const {createJournal}=require('./journal-core.cjs');
const {outlookEmulator}=require('./hosted-outlook-emulator.cjs');
const {personalMailbox}=require('../microsoft/compose.js');
const model=require('../customer-database/model.cjs');
const {customer}=require('../customer-activity/records.cjs');
const {branch}=require('../routes/crm-email-preview-gate.js');
const owner='fictional-hosted-owner',workspaceId='qa-hosted-workspace';
const key='james:crm:private-hosted-fictional:20261217:v1';
const maxRaw=16*1024*1024,maxCompressed=2*1024*1024;
const person={name:'Tony Ellis',company:'546 Goat Herders',role:'Site Manager',email:'tony@example.invalid',site:'123 Main Street, Las Vegas, NV 89167'};
const appointments=[{id:'appt-tony',person,history:'Prior fictional service inquiry'}];
const CAS="local old=redis.call('GET',KEYS[1]); if (ARGV[1]=='absent' and old) or (ARGV[1]=='present' and old~=ARGV[2]) then return 0 end; redis.call('SET',KEYS[1],ARGV[3]); if redis.call('GET',KEYS[1])~=ARGV[3] then return -1 end; return 1";
function enabled(env=process.env){
 return env.VERCEL==='1'&&env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===branch&&env.JAMES_CRM_CONTROLLED_EMAIL_TEST==='enabled'&&env.JAMES_CRM_OFFLINE_FIXTURE!=='1';
}
function allowedHost(req,env=process.env){const host=String(req.headers?.host||'').toLowerCase();return enabled(env)&&[env.VERCEL_URL,env.VERCEL_BRANCH_URL].filter(Boolean).map(x=>x.toLowerCase()).includes(host);}
async function kvCommand(args){
 if(!enabled()||args[0]!=='GET'&&args[0]!=='EVAL'||(args[0]==='GET'?args[1]:args[3])!==key||!process.env.KV_REST_API_URL||!process.env.KV_REST_API_TOKEN)throw Error('QA_STORAGE_UNAVAILABLE');
 const result=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(8000)});
 const data=await result.json();if(!result.ok||data.error)throw Error('QA_STORAGE_UNAVAILABLE');return data.result;
}
const empty=()=>({version:1,rows:[],provider:null});
function decode(raw){
 if(raw===null)return empty();
 if(typeof raw!=='string'||raw.length>maxCompressed*2)throw Error('QA_STORAGE_INVALID');
 const compressed=Buffer.from(raw,'base64');if(compressed.length>maxCompressed)throw Error('QA_STORAGE_LIMIT');
 const s=JSON.parse(gunzipSync(compressed,{maxOutputLength:maxRaw}).toString('utf8'));
 if(s.version!==1||!Array.isArray(s.rows)||s.rows.some(x=>!Array.isArray(x)||x.length!==2||typeof x[0]!=='string'||typeof x[1]!=='string'))throw Error('QA_STORAGE_INVALID');
 return s;
}
function encode(s){const raw=Buffer.from(JSON.stringify(s));if(raw.length>maxRaw)throw Error('QA_STORAGE_LIMIT');const data=gzipSync(raw);if(data.length>maxCompressed)throw Error('QA_STORAGE_LIMIT');return data.toString('base64');}
function memory(s){const rows=new Map(s.rows);return {get:k=>rows.get(k)??null,cas:(k,old,v)=>{if((rows.get(k)??null)!==old)return false;rows.set(k,v);return true;},list:prefix=>[...rows].reverse().filter(([k])=>k.startsWith(prefix)).map(([,v])=>JSON.parse(v)),rows};}
async function withState(command,secret,work,now=Date.now,liveConfig=null){
 if(typeof secret!=='string'||secret.length<32)throw Error('QA_STORAGE_UNAVAILABLE');
 let raw=await command(['GET',key]),old=decode(raw);const m=memory(old),provider=outlookEmulator({persisted:old.provider});
 const flush=async()=>{
  const next={version:1,rows:[...m.rows],provider:provider.snapshot()};
  if(raw!==null&&JSON.stringify(next)===JSON.stringify(old))return;
  const encoded=encode(next),saved=await command(['EVAL',CAS,1,key,raw===null?'absent':'present',raw||'',encoded]);
  if(saved!==1)throw Error(saved===0?'QA_CONCURRENT_CHANGE':'QA_STORAGE_UNAVAILABLE');
  raw=encoded;old=decode(encoded);
 };
 const store=createJournal({...m,owner,workspaceId,sender:{name:'Fictional Salesperson',email:personalMailbox},reviewKey:createHmac('sha256',secret).update(key).digest(),now,readAppointment:id=>appointments.find(a=>a.id===id)||null,outlookFixture:{open:provider.open},liveConfig,flush});
 const registryKey=model.registryKey(owner),identityKey=model.identityKey(owner,workspaceId);
 if(!m.get(registryKey)){
  const doc={...model.empty(),revision:1,companies:[{...customer({id:'existing-company',name:person.company,contacts:[{id:'existing-contact',name:person.name,email:person.email,phone:''}],source:'customer-database'}),website:'',industry:'',status:'',tags:[],revision:1,locations:[{id:'fixture-location',address:'123 Main Street',city:'Las Vegas',state:'NV',postal_code:'89167',country:''}],sources:[],provenance:{},notes:[],activities:[],nextActions:[],history:[]}]};
  m.cas(registryKey,null,JSON.stringify({version:1,workspaces:[{id:workspaceId,name:'Fictional permitted workspace',createdAt:new Date(now()).toISOString()}],operations:[]}));
  m.cas(identityKey,null,JSON.stringify(doc));
 }
 const doc=await store.canonical.load(owner,workspaceId);
 const known=doc.companies.map(c=>({id:c.id,company:c.name,site:[c.locations[0]?.address,c.locations[0]?.city,c.locations[0]?.state,c.locations[0]?.postal_code].filter(Boolean).join(', ')}));
 const fictional=(value,s)=>!value||/^[^@]+@[^@]+\.invalid$/i.test(value)||s.id===liveConfig?.id&&value.toLowerCase()===personalMailbox;
 const ensureFictional=s=>{const addresses=[s.person?.email,s.composer?.to,...[s.draft,s.notes].flatMap(v=>String(v||'').match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi)||[])];if(addresses.some(v=>!fictional(v,s)))throw Error('Use fictional contact information and an example.invalid email address for private QA.');};
 const basePrepare=store.prepare;store.prepare=async s=>{ensureFictional(s);return basePrepare(s);};
 const baseSave=store.save;store.save=async(s,old)=>{ensureFictional(s);return baseSave(s,old);};
 const result=await work({store,appointments,known,now,liveVisitId:liveConfig?.id});
 await flush();
 return result;
}
module.exports={enabled,allowedHost,kvCommand,withState,key};
