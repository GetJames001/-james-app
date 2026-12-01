// Read bounded reservation data only. Embedded HTML and its URLs are never executed or fetched.
function reservations(payload){
 const records=[];
 let remaining=150000,visited=0;
 function collect(value,depth){
  if(!value||depth>5||records.length>=50)return;
  if(Array.isArray(value)){for(const entry of value.slice(0,50))collect(entry,depth+1);return;}
  if(typeof value!=='object')return;
  if(value['@graph'])collect(value['@graph'],depth+1);
  if(typeof value['@type']==='string'&&value['@type'].endsWith('Reservation'))records.push(value);
 }
 function walk(part,depth){
  if(!part||++visited>100||depth>10||remaining<=0)return;
  if(part.mimeType==='text/html'&&!part.filename&&typeof part.body?.data==='string'){
   const html=Buffer.from(part.body.data.slice(0,Math.ceil(remaining*4/3)),'base64url').toString('utf8');
   remaining-=Buffer.byteLength(html);
   for(const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    try{collect(JSON.parse(m[1]),0);}catch{}
   }
  }
  for(const child of (part.parts||[]).slice(0,100))walk(child,depth+1);
 }
 walk(payload,0);return records;
}
module.exports={reservations};
