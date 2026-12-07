'use strict';
const {SaxesParser}=require('saxes');
const {requireAuth,privateNoStore}=require('../auth.js');
const sources=new Map([
 ['recipes',['Budget Bytes','https://www.budgetbytes.com/feed/','budgetbytes.com']],
 ['business',['PBS News','https://www.pbs.org/newshour/feeds/rss/headlines','pbs.org']],
 ['life',['NPR Life Kit','https://feeds.npr.org/510338/podcast.xml','npr.org']]
]);
const cache=new Map();
function allowedUrl(value,hosts){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&hosts.some(h=>u.hostname===h||u.hostname.endsWith('.'+h))?u.href:null;}catch{return null;}
}
async function readFeed(source,limit=6){
 const [publisher,url,...hosts]=source;
 const imageHosts=[...hosts,...(publisher==='PBS News'?['pbs.twimg.com','d3i6fh83elv35t.cloudfront.net']:[]),...(publisher==='NPR Life Kit'?['nprstatic.org']:[])];
 const photoUrl=value=>allowedUrl(String(value||'').replace(/^http:/i,'https:'),imageHosts);
 const response=await fetch(url,{signal:AbortSignal.timeout(9000),redirect:'error'});
 if(!response.ok||!response.body)throw Error('Feed unavailable');
 const items=[],stack=[],parser=new SaxesParser(),decoder=new TextDecoder();
 let item=null,field='',bytes=0;
 parser.on('doctype',()=>{throw Error('Invalid feed');});
 parser.on('opentag',tag=>{
  const parent=stack.at(-1);stack.push(tag.name);
  if(tag.name==='item'&&['channel','rdf:RDF'].includes(parent))item={title:'',link:'',description:'', 'content:encoded':''};
  if(item&&['media:thumbnail','itunes:image','media:content','enclosure'].includes(tag.name)){
   const attrs=tag.attributes;
   if(['media:thumbnail','itunes:image'].includes(tag.name)||attrs.medium==='image'||String(attrs.type).startsWith('image/')){
    item.photo ||= photoUrl(attrs.url||attrs.href);
   }
  }
  if(item&&parent==='item'&&['title','link','description','content:encoded'].includes(tag.name))field=tag.name;
 });
 const append=text=>{if(item&&field)item[field]=(item[field]+text).slice(0,4096);};
 parser.on('text',append);parser.on('cdata',append);
 parser.on('closetag',tag=>{
  stack.pop();if(tag.name===field)field='';
  if(tag.name==='item'&&item){
   const link=allowedUrl(item.link.trim(),hosts);
   if(link&&item.title.trim()&&!items.some(row=>row.url===link)){
    const html=item['content:encoded']||item.description;
    const photo=item.photo||photoUrl(html.match(/<img[^>]+\bsrc=["']([^"']+)["']/i)?.[1]);
    const summary=item.description.replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim().slice(0,600);
    if(publisher!=='PBS News'||(photo && /^\/newshour\/(economy|nation|world|politics|health|science|arts|education)\/[^/]+/.test(new URL(link).pathname)))items.push({title:item.title.trim().slice(0,160),url:link,photo,summary});
   }
   item=null;
  }
 });
 const reader=response.body.getReader();
 try{
  while(items.length<limit){
   const {done,value}=await reader.read();
   if(done){parser.write(decoder.decode()).close();break;}
   bytes+=value.byteLength;if(bytes>1536*1024)throw Error('Feed too large');
   parser.write(decoder.decode(value,{stream:true}));
  }
 }finally{await reader.cancel();}
 if(!items.length)throw Error('No stories');
 return {publisher,items:items.slice(0,limit)};
}
const subjects=new Map([['sales-books','selling'],['business-books','business'],['life-books','self-help']]);
async function readBooks(key){
 const year=new Date().getFullYear();
 const query=new URLSearchParams({q:'subject:'+subjects.get(key)+' AND first_publish_year:['+(year-5)+' TO '+year+']',sort:'new',language:'eng',limit:'12',fields:'key,title,author_name,first_publish_year,cover_i'});
 const response=await fetch('https://openlibrary.org/search.json?'+query,{signal:AbortSignal.timeout(9000),headers:{'User-Agent':'James-Lifestyle/1.0 (https://getjames.ai)'}});
 if(!response.ok)throw Error('Catalogue unavailable');
 const data=await response.json();
 const items=(data.docs||[]).filter(book=>/^\/works\/OL\d+W$/.test(book.key)&&book.title).slice(0,4).map(book=>({
  title:book.title,url:'https://openlibrary.org'+book.key,author:(book.author_name||[]).slice(0,2).join(', '),
  year:book.first_publish_year,photo:Number.isSafeInteger(book.cover_i)?'https://covers.openlibrary.org/b/id/'+book.cover_i+'-M.jpg':null
 }));
 if(!items.length)throw Error('No books');
 return {publisher:'Open Library',items};
}
async function citySights(city){
 const params=new URLSearchParams({action:'query',format:'json',formatversion:'2',titles:city,prop:'revisions',rvslots:'main',rvprop:'content',redirects:'1'});
 const response=await fetch('https://en.wikivoyage.org/w/api.php?'+params,{signal:AbortSignal.timeout(7000),headers:{'User-Agent':'JamesTravel/1.0 (https://getjames.ai)'}});
 if(!response.ok)throw Error();
 const json=await response.json(),guide=json.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content||'';
 const sights=[];
 for(const match of guide.matchAll(/\{\{see\s*\|[^{}]{0,1200}?\bname\s*=\s*([^|}\n]+)/gi)){
  const name=match[1].replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g,'$2').trim();
  if(name&&name.length<=100&&!/[<>{}]/.test(name)&&!sights.includes(name))sights.push(name);
  if(sights.length===3)break;
 }
 return {items:sights};
}
// Curated real photographs; each resource, description page and credit were checked together.
const commonsThumb='https://thumb.wikimedia.org/wikipedia/commons/thumb/';
function travelPhoto(title,file,hash,credit,license='CC BY-SA 4.0',width=960){
 const f=encodeURIComponent(file),licenseUrl=license==='CC BY 2.0'?'https://creativecommons.org/licenses/by/2.0/':'https://creativecommons.org/licenses/by-sa/4.0/';
 return Object.freeze({title,imageUrl:commonsThumb+hash+'/'+f+'/'+width+'px-'+f,sourceUrl:'https://commons.wikimedia.org/wiki/File:'+f,credit,license,licenseUrl});
}
const photoCities=new Map([
 ['chicago',Object.freeze({destination:'Chicago, Illinois',
  cover:travelPhoto('Chicago skyline from near Adler Planetarium','Chicago_September_2016-33.jpg','7/72','Alvesgaspar','CC BY-SA 4.0',1280),
  items:Object.freeze([
   travelPhoto('Millennium Park','Skyline_from_Millennium_Park.jpg','3/3c','Peter Fitzgerald'),
   travelPhoto('Art Institute of Chicago','Art_Institute_of_Chicago_from_across_Michigan_Avenue.jpg','d/d8','Beyond My Ken'),
   travelPhoto('Chicago Riverwalk','Chicago_Riverwalk.jpg','b/b6','Jrbarc!')
  ])})],
 ['los angeles',Object.freeze({destination:'Los Angeles, California',
  cover:travelPhoto('Downtown Los Angeles and the San Gabriel Mountains','LA_San_Gabriel_Mountains.jpg','c/c0','Todd Jones','CC BY 2.0'),
  items:Object.freeze([
   travelPhoto('Griffith Observatory','Griffith_Observatory,_Los_Angeles.png','d/db','Srishti Sethi'),
   travelPhoto('Los Angeles Union Station','Los_Angeles._Union_Station._Exterior._2022-03-02_15-48-48.jpg','a/a5','Shesmax (Maxim Shesterikov)')
  ])})]
]);
const noTravelPhotos=()=>({destination:null,cover:null,items:[]});
function destinationCity(value){
 const city=String(value||'').toLowerCase().trim().replace(/\s+/g,' ');
 if(/^chicago(?:(?:,\s*|\s+)(?:il|illinois))?$/.test(city))return 'chicago';
 if(/^(?:los angeles|l\.?\s*a\.?)(?:(?:,\s*|\s+)(?:ca|california))?$/.test(city))return 'los angeles';
 return null;
}
async function travelDestination(city,zip,fetchImpl=fetch){
 const byCity=destinationCity(city);
 if(city&&!byCity)return noTravelPhotos();
 if(!zip)return photoCities.get(byCity)||noTravelPhotos();
 const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
 url.search=new URLSearchParams({name:zip,countryCode:'US',count:'10',format:'json'});
 try{
  const response=await fetchImpl(url,{signal:AbortSignal.timeout(5000),redirect:'error'});
  if(!response.ok)return noTravelPhotos();
  const result=await response.json();
  const matches=(Array.isArray(result.results)?result.results:[]).slice(0,10).filter(row=>row?.country_code==='US'&&Array.isArray(row.postcodes)&&row.postcodes.includes(zip)&&typeof row.name==='string'&&typeof row.admin1==='string');
  const municipalities=new Map(matches.map(row=>[(row.name+','+row.admin1).trim().toLowerCase(),row]));
  if(municipalities.size!==1)return noTravelPhotos();
  const place=[...municipalities.values()][0],byZip=destinationCity(place.name+','+place.admin1);
  if(!byZip||(byCity&&byCity!==byZip))return noTravelPhotos();
  return photoCities.get(byZip)||noTravelPhotos();
 }catch{return noTravelPhotos();}
}

module.exports=async(req,res)=>{
 privateNoStore(res);if(!requireAuth(req,res))return;
 if(req.method!=='GET')return res.status(405).end();
 const key=req.query?.source;
 if(key==='travel-destination'){
  const {city,zip}=req.query;
  if((city!==undefined&&(typeof city!=='string'||!city.trim()||city.length>100||/[\u0000-\u001f]/.test(city)))||
     (zip!==undefined&&(typeof zip!=='string'||!/^\d{5}$/.test(zip)))||
     (city===undefined&&zip===undefined))return res.status(400).json({error:'Invalid destination'});
  return res.json(await travelDestination(city,zip));
 }
 if(key==='sights'){
  const city=req.query.city;
  if(typeof city!=='string'||!city.trim()||city.length>100)return res.status(400).json({error:'Invalid city'});
  try{return res.json(await citySights(city));}catch{return res.status(503).json({error:'Guide unavailable'});}
 }
 const source=sources.get(key);if(!source&&!subjects.has(key))return res.status(400).json({error:'Unknown feed'});
 const saved=cache.get(key);if(saved&&Date.now()-saved.time<900000)return res.json(saved.data);
 try{const data=subjects.has(key)?await readBooks(key):await readFeed(source);cache.set(key,{data,time:Date.now()});return res.json(data);}
 catch{return res.status(503).json({error:'Feed unavailable'});}
};


module.exports.readFeed=readFeed;

module.exports.travelDestination=travelDestination;
