'use strict';
const {createHash}=require('node:crypto');
const pinPage=id=>typeof id==='string'&&/^\d{1,30}$/.test(id)?'https://www.pinterest.com/pin/'+id+'/':null;
const recipeKey=value=>createHash('sha256').update(value).digest('hex');
function pinImageUrl(input){
 try{
  const u=new URL(input);
  if(u.origin==='https://i.pinimg.com'&&!u.username&&!u.password&&u.pathname!=='/'&&!u.search&&!u.hash&&u.href.length<=1000)return u.href;
 }catch{}
 return null;
}
async function getImagePin(kv,key,id,legacySource){
 const page=pinPage(id);
 if(!page)return null;
 const pinId=recipeKey(page),publisherId=legacySource?recipeKey(
  legacySource.hostname.replace(/^www\./,'')+legacySource.pathname.replace(/\/$/,'')):null;
 const [current,legacy]=await Promise.all([kv('HGET',key,pinId),publisherId?kv('HGET',key,publisherId):null]);
 const rows=[[pinId,current],[publisherId,legacy]].flatMap(([idHash,raw])=>raw?[{idHash,raw,saved:JSON.parse(raw)}]:[]);
 const complete=saved=>saved?.sourceKind==='pin-image'&&saved.visualOnly===true||Array.isArray(saved?.ingredients)&&saved.ingredients.length>0&&
  (Array.isArray(saved.steps)&&saved.steps.length>0||saved.sourceKind==='pin-image'&&saved.directionsAbsent===true);
 if(rows.some(row=>complete(row.saved)&&(row.saved.pinUrl===page||row.idHash===publisherId)))return null;
 const row=rows.find(({saved})=>saved.kind==='saved-pin'&&saved.pinUrl===page&&saved.importReason!=='excluded_recipe');
 if(!row)return null;
 const photo=pinImageUrl(row.saved.photo);
 return photo?{...row,page,photo}:null;
}
function verifiedImageRecipe(input,pin){
 if(!pin||input?.confirmed!==true)return null;
 const line=value=>typeof value==='string'&&!/[\x00-\x1f\x7f<>]/.test(value)?value.trim():null;
 const title=line(input.title);
 const lines=(rows,max)=>Array.isArray(rows)&&rows.length>=1&&rows.length<=40
  ? rows.map(value=>line(value)).every(value=>value&&value.length<=max) ? rows.map(value=>line(value)) : null : null;
 const categories=new Map([['entrees','Entrées'],['sides','Sides'],['desserts','Desserts'],['beverages','Beverages'],['other','Other']]);
 const selected=categories.get(input.category===undefined&&!input.visualOnly?'beverages':input.category);
 const visualOnly=input.visualOnly===true;
 if(!selected||!title||title.length>160||/^(?:pinterest pin|saved recipe pin|pin)$/i.test(title)||
    (visualOnly&&input.directionsAbsent===true))return null;
 if(visualOnly&&(input.ingredients?.length||input.steps?.length))return null;
 const ingredients=lines(input.ingredients,240),steps=lines(input.steps,450);
 const directionsAbsent=input.directionsAbsent===true&&Array.isArray(input.steps)&&input.steps.length===0;
 if(!visualOnly&&(!ingredients||(!steps&&!directionsAbsent)||(input.directionsAbsent===true&&!directionsAbsent)))return null;
 return {title,url:pin.page,pinUrl:pin.page,sourceUrl:pin.page,sourceKind:'pin-image',
  publisher:'Saved Pinterest Meals · Recipe image',saved:pin.saved.saved,
  recipeCategory:[selected],...(visualOnly?{visualOnly:true}:{
   ingredients,steps:steps||[],...(directionsAbsent?{directionsAbsent:true}:{})}),
  photo:pin.photo,photoCredit:'Saved Pinterest image'};
}
async function readBestPinImage(photo,fetchImpl=fetch){
 const source=pinImageUrl(photo);
 if(!source)return null;
 const url=new URL(source),variant=/^\/(\d{2,4})x\/([a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{32}\.(?:jpe?g|png|webp))$/i.exec(url.pathname);
 if(variant&&Number(variant[1])<736){
  // Same pin asset hash, larger standard Pinterest rendition only. Do
  // not replace its original stored URL or try unrelated variants.
  url.pathname='/736x/'+variant[2];
  const higher=await readPinImage(url.href,fetchImpl).catch(()=>null);
  if(higher)return higher;
 }
 return readPinImage(source,fetchImpl);
}
async function readPinImage(photo,fetchImpl=fetch){
 const safe=pinImageUrl(photo);
 if(!safe)return null;
 const response=await fetchImpl(safe,{redirect:'error',signal:AbortSignal.timeout(7000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
 const type=response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase();
 const max=4*1024*1024;
 if(!response.ok||!['image/jpeg','image/png','image/webp'].includes(type)||Number(response.headers.get('content-length'))>max||!response.body)return null;
 const reader=response.body.getReader(),parts=[];
 let size=0;
 try{
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   size+=value.length;if(size>max)return null;parts.push(Buffer.from(value));
  }
 }finally{await reader.cancel().catch(()=>{});}
 const bytes=Buffer.concat(parts,size);
 const jpeg=bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
 const png=bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const webp=bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 if(!(type==='image/jpeg'&&jpeg||type==='image/png'&&png||type==='image/webp'&&webp))return null;
 return {bytes,type};
}
module.exports={getImagePin,verifiedImageRecipe,readPinImage,readBestPinImage};
