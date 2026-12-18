'use strict';
// Bounded fictional attachments; no upload to a mail provider.
const {createHash}=require('node:crypto');
const formats={txt:'text/plain',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg'};
function readFiles(raw){
 let files;try{files=JSON.parse(raw);}catch{throw Error('Choose valid attachments.');}
 if(!Array.isArray(files)||files.length>4)throw Error('Choose up to four attachments.');
 let total=0;const names=new Set();
 return files.map(f=>{
  const name=f?.name,ext=typeof name==='string'?name.split('.').at(-1).toLowerCase():'';
  if(!/^[\w .()-]{1,120}$/.test(name||'')||!formats[ext]||names.has(name.toLowerCase())||typeof f.base64!=='string'||f.base64.length>1300000)throw Error('Choose supported attachments with distinct filenames.');
  const bytes=Buffer.from(f.base64,'base64');total+=bytes.length;names.add(name.toLowerCase());
  if(!bytes.length||bytes.toString('base64')!==f.base64||total>750000)throw Error('Choose attachments totaling no more than 750 KB.');
  const valid=ext==='txt'?!bytes.includes(0):ext==='pdf'?bytes.subarray(0,5).toString()==='%PDF-':ext==='png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):['jpg','jpeg'].includes(ext)?bytes[0]===255&&bytes[1]===216:bytes.subarray(0,4).equals(Buffer.from('504b0304','hex'));
  if(!valid)throw Error('Choose a file matching its extension.');
  return {name,contentType:formats[ext],size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),base64:f.base64};
 });
}
function filesOf(d){return d.attachments|| (d.attachment?readFiles(JSON.stringify([{name:d.attachment.name,base64:Buffer.from(d.attachment.content).toString('base64')}])):[]);}
module.exports={readFiles,filesOf};
