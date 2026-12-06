'use strict';
const {createHash}=require('node:crypto');
const {requireAuth,configuredIdentity,privateNoStore}=require('../auth');
const {getImagePin,verifiedImageRecipe,readBestPinImage}=require('../cookbook-pin-image');
const publishers=new Map(Object.entries({'iheartrecipes.com':'I Heart Recipes','girlgonegourmet.com':'Girl Gone Gourmet','mycoffeehasbutter.com':'My Coffee Has Butter','eatwell101.com':'Eatwell101','budgetbytes.com':'Budget Bytes','simplyrecipes.com':'Simply Recipes','allrecipes.com':'Allrecipes','seriouseats.com':'Serious Eats','skinnytaste.com':'Skinnytaste','themodernproper.com':'The Modern Proper','loveandlemons.com':'Love and Lemons','sallysbakingaddiction.com':'Sally’s Baking Addiction'}));
function sourceUrl(value){
 try{
  const u=new URL(value),host=u.hostname.replace(/^www\./,'');
  if(u.protocol!=='https:'||u.username||u.password||u.port||!publishers.has(host)||u.pathname==='/')return null;
  u.search='';u.hash='';return u;
 }catch{return null;}
}
const {weeklyRecipes,hasScallops}=require('../weekly-recipes');
const clean=s=>typeof s==='string'?s.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim().slice(0,1200):'';
function article(html,url){
 const pending=[];
 const recipes=new Map();
 const types=node=>[node?.['@type']].flat().map(type=>typeof type==='string'?type.replace(/^https?:\/\/schema\.org\//,''):type);
 const samePage=value=>{
  const address=typeof value==='string'?value:value?.['@id']||value?.url;
  if(typeof address!=='string'||!address||address.startsWith('#'))return false;
  try{
   const target=new URL(address,url);
   const query=value=>{
    const pairs=new URLSearchParams(value.search);
    for(const key of [...pairs.keys()])if(/^utm_|^fbclid$|^epik$/i.test(key))pairs.delete(key);
    pairs.sort();return pairs.toString();
   };
   return target.origin===url.origin&&target.pathname.replace(/\/$/,'')===url.pathname.replace(/\/$/,'')&&query(target)===query(url);
  }catch{return false;}
 };
 let collection=false;
 for(const block of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  try{pending.push(JSON.parse(block[1]));}catch{}
 }
 while(pending.length){
  const node=pending.pop();if(!node||typeof node!=='object')continue;
  if(Array.isArray(node)){pending.push(...node);continue;}
  const nodeTypes=types(node);
  // A related-recipe carousel must not veto a genuine recipe beside it.
  // Never descend into a listing's items to silently select its first dish.
  if(nodeTypes.includes('CollectionPage')){
   collection ||= !node.url&&!node['@id']||samePage(node.url)||samePage(node['@id']);
   continue;
  }
  if(nodeTypes.includes('ItemList'))continue;
  for(const child of ['@graph','mainEntity'])if(node[child])pending.push(node[child]);
  if(!nodeTypes.includes('Recipe'))continue;
  const ingredients=(Array.isArray(node.recipeIngredient)?node.recipeIngredient:[node.recipeIngredient]).map(clean).filter(Boolean);
  const steps=[];
  function instructions(part,depth=0){
   if(depth>16||steps.length>100)return;
   if(Array.isArray(part))part.forEach(child=>instructions(child,depth+1));
   else if(part?.itemListElement)instructions(part.itemListElement,depth+1);
   else {const line=clean(part?.text||part);if(line)steps.push(line);}
  }
  instructions(node.recipeInstructions);
  const title=clean(node.name).slice(0,200);
  if(!title||!ingredients.length||!steps.length||ingredients.length>100||steps.length>100)continue;
  const image=[node.image].flat()[0],photo=image?.url||image;
  const categories=[node.recipeCategory].flat().map(value=>clean(value).slice(0,80)).filter(Boolean).slice(0,8);
  const recipe={url:url.href,title,publisher:publishers.get(url.hostname.replace(/^www\./,''))||url.hostname.replace(/^www\./,''),
   ingredients,steps,photo:typeof photo==='string'&&photo.startsWith('https://')?photo:null,
   ...(categories.length?{recipeCategory:categories}:{})};
  const anchor=[node.url,node['@id'],node.mainEntityOfPage].some(samePage);
  const identity=JSON.stringify([title,ingredients,steps]),old=recipes.get(identity);
  if(!old||anchor&&!old.anchor||anchor===old.anchor&&((recipe.photo&&!old.recipe.photo)||(categories.length&&!old.recipe.recipeCategory))){
   recipes.set(identity,{recipe,anchor});
  }
 }
 const found=[...recipes.values()],anchors=found.filter(item=>item.anchor);
 if(anchors.length===1)return anchors[0].recipe;
 return !collection&&found.length===1?found[0].recipe:null;
}
// Connect to the checked public address even if the publisher's DNS changes.
function externalPage(value) {
 try {
  const url=new URL(value);
  if(url.protocol==='https:' && !url.port && !url.username && !url.password &&
     /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) && url.pathname!=='/') return url;
 } catch {}
 return null;
}
function publicAddress(address) {
 const [a,b,c]=address.split('.').map(Number);
 return require('node:net').isIPv4(address) && a>0 && a<224 && ![10,127].includes(a) &&
  !(a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)) &&
  !(a===198&&(b===18||b===19||b===51&&c===100)) && !(a===203&&b===0&&c===113) &&
  !(a===100&&b>=64&&b<=127) && !(a===169&&b===254) && !(a===172&&b>=16&&b<=31);
}
function recipeDestination(html,base) {
 const urls=new Set();
 const printView=/\/wprm_print\//.test(base.pathname);
 for(const a of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)){
  const publisherBack=printView&&/\bid\s*=\s*["']wprm-print-button-back["']/i.test(a[1]);
  if(!publisherBack&&!/^(?:see|view|get|read)(?: the| full| the full)? recipe[.!→»\s]*$/i.test(clean(a[2])))continue;
  const href=a[1].match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
  if(!href||href.startsWith('#'))continue;
  try{const next=externalPage(new URL(href.replace(/&amp;/g,'&'),base));if(next&&(!publisherBack||next.origin===base.origin)){next.hash='';if(next.href!==base.href)urls.add(next.href);}}catch{}
 }
 return urls.size===1?new URL([...urls][0]):null;
}
async function publisherHtml(start) {
 const signal=AbortSignal.timeout(8000);
 let url=start,followedButton=false;
 const seen=new Set();
 for(let hop=0;hop<4;hop++){
  if(seen.has(url.href))return null;
  seen.add(url.href);
  const ips=await require('node:dns').promises.resolve4(url.hostname);
  if(!ips.length||!ips.every(publicAddress)||signal.aborted)return null;
  const response=await new Promise((resolve,reject)=>{
   const request=require('node:https').get(url,{family:4,agent:false,autoSelectFamily:false,signal,
    headers:{Accept:'text/html','Accept-Encoding':'identity'},
    lookup:(_name,options,done)=>options.all?done(null,[{address:ips[0],family:4}]):done(null,ips[0],4)
   },resolve);
   request.on('error',reject);
  });
  try {
   if([301,302,303,307,308].includes(response.statusCode)&&response.headers.location){
    url=externalPage(new URL(response.headers.location,url));if(!url)return null;
    continue;
   }
   if(response.statusCode===401||response.statusCode===403)throw Error('PUBLISHER_ACCESS_RESTRICTED');
   if(response.statusCode===429)throw Error('PUBLISHER_RATE_LIMITED');
   if(response.statusCode===404||response.statusCode===410)throw Error('PUBLISHER_NOT_FOUND');
   if(response.statusCode>=500)throw Error('PUBLISHER_UNAVAILABLE');
   if(response.statusCode!==200||!response.headers['content-type']?.includes('text/html'))return null;
   const parts=[];let size=0;
   for await(const part of response){size+=part.length;if(size>3000000)return null;parts.push(part);}
   const html=Buffer.concat(parts).toString('utf8'),recipe=article(html,url);
   if(recipe)return recipe;
   if(followedButton)return null;
   const next=recipeDestination(html,url);if(!next)return null;
   followedButton=true;url=next;
  } finally {response.destroy();}
 }
 return null;
}
// The recipe publisher supplies a 150-pixel schema thumbnail and a separate
// full-resolution article photo. Fix the exact thumbnail on prior saves without
// changing the recipe, its source link, or any image a different recipe uses.
function useFullPublisherPhoto(recipe){
 if(!recipe||recipe.kind==='saved-pin')return recipe;
 const small='https://goodforrecipes.com/wp-content/uploads/2025/12/shrimp-sausage-dirty-rice-2025-12-02-082130-150x150-1.webp';
 if(recipe.photo!==small)return recipe;
 const source=externalPage(recipe.url);
 if(source?.origin!=='https://goodforrecipes.com'||source.pathname.replace(/\/$/,'')!=='/shrimp-sausage-dirty-rice')return recipe;
 return {...recipe,photo:'https://goodforrecipes.com/wp-content/uploads/2025/12/shrimp-sausage-dirty-rice-2025-12-02-082130.webp'};
}
async function readPublisher(url){
 const known='https://www.eatwell101.com/parmesan-roasted-brussels-sprouts';
 if(url.href.replace(/\/$/,'').replace('https://eatwell101.com','https://www.eatwell101.com')===known)return {
  url:known,title:'Garlic Parmesan Roasted Brussels Sprouts',publisher:'Eatwell101 · Christina Cherrier · Serves 6',photo:'https://www.eatwell101.com/wp-content/uploads/2020/09/Parmesan-Roasted-Brussels-Sprouts-1-1200x800.jpg',
  ingredients:['1 lb Brussels sprouts','3 tbsp olive oil or melted butter','3 garlic cloves, minced','½ cup grated Parmesan','1 tsp Italian seasoning','½ tsp kosher salt and black pepper to taste'],
  steps:['Heat the oven to 400°F. Trim, halve and dry the sprouts.','Toss with the oil, garlic, Parmesan and seasonings. Spread in one layer on a baking sheet.','Roast on the center rack for 25–30 minutes until golden.']};
 return useFullPublisherPhoto(await publisherHtml(url));
}
function boardReference(pin) {
 if (!pin || typeof pin.url !== 'string' || !/^https:\/\/www\.pinterest\.com\/pin\/\d+\/$/.test(pin.url)) return null;
 let source = pin.url, photo = null;
 try {
  const u = new URL(pin.recipeSource);
  if (u.protocol === 'https:' && !u.username && !u.password && u.href.length <= 4096) source = u.href;
 } catch {}
 try {
  const u = new URL(pin.image);
  if (u.protocol === 'https:' && u.hostname === 'i.pinimg.com' && !u.username && !u.password) photo = u.href;
 } catch {}
 return {title:clean(pin.title).slice(0,200) || 'Saved recipe Pin', publisher:'Saved Pinterest Meals · Pinterest', url:source, pinUrl:pin.url, photo, kind:'saved-pin'};
}
function boardPublisher(pin){
 const source=pin&&externalPage(pin.url);
 if(!source)return null;
 if(pin.pinUrl==='https://www.pinterest.com/pin/351773420915022159/')
  return new URL('https://www.girlgonegourmet.com/slow-cooked-short-rib-ragu/');
 // Confirmed destination for Michael's saved collard-greens Pin.
 if(pin.pinUrl==='https://www.pinterest.com/pin/351773420886162058/')
  return new URL('https://iheartrecipes.com/crock-pot-collard-greens-and-ham-hocks-soul-food/');
 // Michael confirmed this publisher destination for the board's otherwise link-only Pin.
 const hasPublisher=!/(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$/i.test(source.hostname);
 if(!hasPublisher&&pin.title==='Southern Candied Yams Recipe (Soul Food Style)')
  return new URL('https://iheartrecipes.com/baked-candied-yams-soul-food/');
 return hasPublisher?source:null;
}
function savedIllustration(recipe,pin){
 if(!recipe)return recipe;
 let picture;
 try{
  const url=new URL(pin?.photo);
  if(url.origin==='https://i.pinimg.com'&&!url.username&&!url.password&&url.pathname!=='/'&&url.href.length<=1000)picture=url.href;
 }catch{}
 let publisherPhoto=false;
 try{
  const url=new URL(recipe.photo);
  publisherPhoto=url.protocol==='https:'&&!url.username&&!url.password;
 }catch{}
 if(!picture)return recipe;
 const approvedRagu=pin.pinUrl==='https://www.pinterest.com/pin/351773420915022159/';
 return approvedRagu||!publisherPhoto
  ? {...recipe,photo:picture,photoCredit:'Saved Pinterest image',...(approvedRagu?{publisher:'Girl Gone Gourmet'}:{})}
  : recipe;
}
const digest=value=>createHash('sha256').update(value).digest('hex');
const legacyKey=url=>digest(url.hostname.replace(/^www\./,'')+url.pathname.replace(/\/$/,''));
const updatePinScript="if redis.call('HGET',KEYS[1],ARGV[1])==ARGV[2] then redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]); return 1 end return 0";
const pendingInterval=reason=>['rate_limited','publisher_unavailable'].includes(reason)?15*60*1000:24*60*60*1000;
const reasonFor=error=>({
 PUBLISHER_ACCESS_RESTRICTED:'publisher_restricted',
 PUBLISHER_RATE_LIMITED:'rate_limited',
 PUBLISHER_NOT_FOUND:'publisher_not_found'
})[error?.message]||'publisher_unavailable';

async function importBoardPin({kv,key,pin,previousSource,readRecipe=readPublisher,now=Date.now()}){
 let publisher=sourceUrl(pin.url)||boardPublisher(pin);
 const pinId=digest(pin.pinUrl);
 let currentLegacy=publisher&&legacyKey(publisher);
 const previous=sourceUrl(previousSource);
 const ids=[...new Set([pinId,currentLegacy,previous&&legacyKey(previous)].filter(Boolean))];
 // Find the pin independent of whether Pinterest now supplies a publisher URL.
 // Legacy rows keyed by the publisher may be adopted only if they belong to
 // this pin, or if they already hold the exact same complete publisher recipe.
 const rows=await kv('HMGET',key,...ids);
 const records=ids.flatMap((id,index)=>rows[index]?[{id,raw:rows[index],saved:JSON.parse(rows[index])}]:[]);
 const known=records.find(row=>row.saved.pinUrl===pin.pinUrl);
 if(known&&known.saved.kind!=='saved-pin')return {status:'existing'};
 if(!publisher&&known){
  // A missing link in a later board response must not erase a previously
  // observed publisher URL or cause a return to Pinterest-only pending.
  publisher=sourceUrl(known.saved.url)||boardPublisher(known.saved);
  if(publisher){
   pin={...pin,url:known.saved.url,photo:pin.photo||known.saved.photo};
   currentLegacy=legacyKey(publisher);
   if(!ids.includes(currentLegacy)){
    const alreadySaved=await kv('HGET',key,currentLegacy);
    if(alreadySaved)records.push({id:currentLegacy,raw:alreadySaved,saved:JSON.parse(alreadySaved)});
   }
  }
 }
 const sourceKey=publisher?digest(publisher.href):'no_source';
 const direct=records.find(row=>row.id===currentLegacy&&row.saved.kind!=='saved-pin'&&row.saved.ingredients?.length&&row.saved.steps?.length);
 if(direct){
  if(!known)return {status:'existing'};
  // Preserve the stored pin and make the existing full recipe hide its pending
  // link in the UI without creating another full copy.
  const linked=JSON.stringify({...known.saved,url:direct.saved.url});
  const updated=await kv('EVAL',updatePinScript,1,key,known.id,known.raw,linked);
  return {status:updated?'existing':'pending'};
 }
 const reason=known?.saved.importReason;
 if(reason&&known.saved.sourceCheckKey===sourceKey&&
    now-(known.saved.sourceCheckedAt||0)<pendingInterval(reason))return {status:'pending',reason};
 let full=null, importReason='no_publisher_link';
 if(publisher){
  try{
   full=savedIllustration(await readRecipe(publisher),{...pin,photo:pin.photo||known?.saved.photo});
   importReason='no_complete_recipe';
   if(!full?.ingredients?.length||!full?.steps?.length)full=null;
   if(full&&hasScallops(full)){full=null;importReason='excluded_recipe';}
  }catch(error){importReason=reasonFor(error);}
 }
 const saved=full
  ? {...full,pinUrl:pin.pinUrl,sourceUrl:pin.url,saved:known?.saved.saved??now}
  : {...(known?.saved||{}),...pin,saved:known?.saved.saved??now,importReason,sourceCheckKey:sourceKey,sourceCheckedAt:now};
 const data=JSON.stringify(saved);
 const wrote=known
  ? await kv('EVAL',updatePinScript,1,key,known.id,known.raw,data)
  : await kv('HSETNX',key,pinId,data);
 if(!wrote){
  const winner=await kv('HGET',key,known?.id||pinId);
  if(winner&&JSON.parse(winner).kind!=='saved-pin')return {status:'existing'};
  return {status:'pending',reason:importReason};
 }
 return full?{status:'added'}:{status:known?'pending':'linked',reason:importReason};
}
function dismissedRecipe(item){
 return item.pinUrl==='https://www.pinterest.com/pin/351773420903715323/'||item.url==='https://www.pinterest.com/pin/351773420903715323/';
}
async function kv(...parts){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(parts)});
 const data=await r.json();if(!r.ok||data.error)throw Error('storage');return data.result;
}
module.exports=async(req,res)=>{
 privateNoStore(res);if(!requireAuth(req,res,{csrf:req.method!=='GET'}))return;
 const key='james:cookbook:v1:'+(process.env.VERCEL_ENV==='production'?'production':'preview')+':'+createHash('sha256').update(configuredIdentity()).digest('hex');
 try{
  const deletedKey=key+':deleted-suggestions';
  const hiddenPinsKey=key+':hidden-pending-pins';
  if(req.method==='POST'&&req.body?.action==='hide_pending_pin'){
   const pin=await getImagePin(kv,key,req.body.pin,sourceUrl(req.body.source));
   if(!pin)return res.status(409).json({error:'This Pending Pin is no longer available to hide'});
   await kv('SADD',hiddenPinsKey,pin.page);
   return res.json({status:'hidden'});
  }
  if(req.method==='GET'&&req.query?.view==='pin-image'){
   const pin=await getImagePin(kv,key,req.query.pin,sourceUrl(req.query.source));
   if(!pin)return res.status(404).json({error:'Saved Pin image not available'});
   const image=await readBestPinImage(pin.photo).catch(()=>null);
   if(!image)return res.status(422).json({error:'Saved Pin image could not be read'});
   res.setHeader('Content-Type',image.type);
   return res.status(200).send(image.bytes);
  }
  if(req.method==='POST'&&req.body?.action==='save_pin_image_recipe'){
   const pin=await getImagePin(kv,key,req.body.pin,sourceUrl(req.body.source));
   if(!pin)return res.status(409).json({error:'This Pending Pin is no longer available to edit'});
   const recipe=verifiedImageRecipe(req.body,pin);
   if(!recipe)return res.status(400).json({error:'Check the photo, title, category and any entered recipe text'});
   if(hasScallops(recipe))return res.status(422).json({error:'This recipe matches an excluded ingredient'});
   const updated=await kv('EVAL',updatePinScript,1,key,pin.idHash,pin.raw,JSON.stringify(recipe));
   if(!updated)return res.status(409).json({error:'This Pending Pin changed; reopen it to continue'});
   return res.json({status:'added'});
  }
  if(req.method==='GET'&&req.query?.view==='deleted')return res.json({urls:await kv('SMEMBERS',deletedKey)});
  if(req.method==='DELETE'){
   let url;try{if(typeof req.body?.url==='string'&&req.body.url.length<=4096)url=new URL(req.body.url);}catch{}
   if(!url||url.protocol!=='https:'||url.username||url.password)return res.status(400).json({error:'Invalid suggestion'});
   await kv('SADD',deletedKey,req.body.url);return res.status(204).end();
  }
  if(req.method==='GET'&&req.query?.view==='discover'){
   const data=await weeklyRecipes({kv,key,readRecipe:readPublisher});
   const saved=(await kv('HVALS',key)).map(value=>JSON.parse(value));
   const deleted=await kv('SMEMBERS',deletedKey);
   const canonical=value=>{const u=new URL(value);return u.hostname.replace(/^www\./,'')+u.pathname.replace(/\/$/,'');};
   const excluded=new Set([...deleted,...saved.flatMap(r=>[r.url,r.sourceUrl].filter(Boolean))].map(canonical));
   return res.json({...data,items:data.items.filter(r=>!excluded.has(canonical(r.url)))});
  }
  if(req.method==='GET'){
   const [values,hidden]=await Promise.all([kv('HVALS',key),kv('SMEMBERS',hiddenPinsKey)]);
   const hiddenPins=new Set(hidden);
   return res.json({items:values.map(value=>useFullPublisherPhoto(JSON.parse(value)))
    .filter(item=>!dismissedRecipe(item)&&!(item.kind==='saved-pin'&&hiddenPins.has(item.pinUrl)))
    .sort((a,b)=>b.saved-a.saved)});
  }
  if(req.method!=='POST')return res.status(405).end();
  const url=sourceUrl(req.body?.url);
  if(req.body?.action==='preview'){
   if(!url)return res.status(400).json({error:'Unsupported recipe source'});
   const recipe=await readPublisher(url);
   if(!recipe||hasScallops(recipe))return res.json({status:'unavailable'});
   return res.json({status:'ready',recipe});
  }
  const pin = boardReference(req.body?.pin);
  if(pin){
   if(dismissedRecipe(pin)||await kv('SISMEMBER',hiddenPinsKey,pin.pinUrl))return res.json({status:'existing'});
   return res.json(await importBoardPin({kv,key,pin,previousSource:req.body?.priorSource}));
  }
  if(!url)return res.json({status:'unsupported'});
  const id=legacyKey(url);
  const previous=await kv('HGET',key,id);
  if(previous)return res.json({status:'existing'});
  const recipe=await readPublisher(url);
  if(recipe&&hasScallops(recipe))return res.json({status:'excluded'});
  if(!recipe)return res.json({status:'unavailable'});
  const record=JSON.stringify({...recipe,saved:Date.now()});
  const added=req.body?.discovery===true
   ? await kv('EVAL',"if redis.call('SISMEMBER',KEYS[2],ARGV[1])==1 then return 0 end return redis.call('HSETNX',KEYS[1],ARGV[2],ARGV[3])",2,key,deletedKey,req.body.url,id,record)
   : await kv('HSETNX',key,id,record);
  return res.json({status:added?'added':'existing'});
 }catch{return res.status(503).json({error:'Recipe book temporarily unavailable'});}
};
module.exports.article=article;
module.exports.sourceUrl=sourceUrl;

module.exports.recipeDestination=recipeDestination;

module.exports.boardPublisher=boardPublisher;


module.exports.readPublisher=readPublisher;

module.exports.importBoardPin=importBoardPin;

module.exports.useFullPublisherPhoto=useFullPublisherPhoto;
