'use strict';
// No network: every OAuth/Graph operation is fulfilled in memory. Actual
// production sender code consumes these generated responses; QA labels remain.
const assert=require('node:assert/strict');
const {openComposeContext}=require('../routes/outlook-compose.js');
const {personalMailbox}=require('../microsoft/compose.js');
function outlookEmulator({uncertain=false,badAttachment=false,mutateBody=false,wrongScope=false,lostPrepare=false,persisted=null}={}){
 const rows=new Map(persisted?.rows||[]),drafts=new Map(persisted?.drafts||[]),calls=[],counts={...(persisted?.counts||{creates:0,sends:0})},state={confirmed:persisted?.confirmed??!uncertain};
 async function command(cmd,...args){
  if(cmd==='GET')return args[0]==='microsoft:personal:refresh_token'?'fictional-refresh':rows.get(args[0])??null;
  if(cmd==='SET'){rows.set(args[0],args[1]);return 'OK';}
  if(cmd==='EVAL'){
   const [script,n,review,claim,revision]=args;
   assert.equal(n,'2');
   if(rows.get(review)!==revision||rows.has(claim))return 0;
   rows.set(claim,revision);return 1;
  }
  throw Error('unexpected KV command');
 }
 const response=(v,status=200)=>({ok:status<400,status,json:async()=>structuredClone(v)});
 async function request(url,options){
  const u=new URL(url),m=options.method||'GET';
  calls.push({host:u.hostname,path:u.pathname,method:m});
  if(u.hostname==='login.microsoftonline.com')return response({access_token:'fictional-access',scope:wrongScope?'User.Read Mail.ReadWrite':'User.Read Mail.ReadWrite Mail.Send'});
  assert.equal(u.hostname,'graph.microsoft.com');assert.equal(options.headers.Authorization,'Bearer fictional-access');
  if(u.pathname==='/v1.0/me')return response({mail:personalMailbox});
  if(u.pathname==='/v1.0/me/messages'&&m==='POST'){
   const data=JSON.parse(options.body);assert.match(data.toRecipients[0].emailAddress.address,/\.invalid$/);
   const id='qa-draft-'+(++counts.creates);
   drafts.set(id,{...data,id,isDraft:true,changeKey:'ck-'+id,from:{emailAddress:{address:personalMailbox}},sender:{emailAddress:{address:personalMailbox}},ccRecipients:[],bccRecipients:[],files:[]});
   if(lostPrepare)throw Error('lost provider draft response');
   return response({id},201);
  }
  if(u.pathname==='/v1.0/me/mailFolders/sentitems')return response({id:'fixture-sent-items'});
  const match=/^\/v1\.0\/me\/messages\/([^/]+)(.*)$/.exec(u.pathname);assert.ok(match,'Unexpected Graph request');
  const d=drafts.get(match[1]);assert.ok(d);const route=match[2];
  if(route==='/attachments'&&m==='POST'){
   const file=JSON.parse(options.body);
   d.files.push({...file,id:'file-'+d.files.length,size:291,isInline:false});d.changeKey+='-f';return response({},201);
  }
  if(route==='/attachments')return response({value:d.files.map(({id,name,size})=>({id,name,size}))});
  if(route.startsWith('/attachments/')){
   const f=d.files.find(f=>f.id===route.split('/').at(-1));assert.ok(f);return response({...f,contentBytes:badAttachment?'YQ==':f.contentBytes});
  }
  if(route==='/send'&&m==='POST'){
   assert.equal(d.isDraft,true,'Duplicate provider send attempted');counts.sends++;d.isDraft=false;return response(null,202);
  }
  if(u.searchParams.get('$select')==='isDraft,parentFolderId')return response({isDraft:d.isDraft||!state.confirmed,parentFolderId:!d.isDraft&&state.confirmed?'fixture-sent-items':'fixture-drafts'});
  if(u.searchParams.get('$select')==='changeKey')return response({changeKey:d.changeKey});
  // Graph returns text with line wrapping and MIME size metadata. Intentionally
  // simulate observed transport shape without applying any lexical change.
  const {files,...body}=d;return response({...body,body:{...body.body,content:mutateBody?'External change':body.body.content.replace(/\n+/g,' ')+'\r\n'}});
 }
 const open=()=>openComposeContext({command,request});
 return {open,calls,counts,drafts,confirm(){state.confirmed=true;},snapshot:()=>({rows:[...rows],drafts:[...drafts],counts,confirmed:state.confirmed})};
}
module.exports={outlookEmulator};
