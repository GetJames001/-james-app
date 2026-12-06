'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {getImagePin,verifiedImageRecipe,readPinImage}=require('../lib/cookbook-pin-image');
const {splitImageRecipe}=require('../cookbook-pin-review');
const id='123456';
const page='https://www.pinterest.com/pin/'+id+'/';
const photo='https://i.pinimg.com/fixtures/drink.jpg';
const saved={kind:'saved-pin',url:page,pinUrl:page,photo,saved:1777};
const kv=async(op,key,idHash)=>{
 assert.equal(op,'HGET');
 assert.equal(idHash,createHash('sha256').update(page).digest('hex'));
 return JSON.stringify(saved);
};
test('recognizes an unheaded Shake instruction without assuming missing directions',()=>{
 assert.deepEqual(splitImageRecipe('INGREDIENTS\n1 oz tequila\nIce\nShake well & enjoy!'),{ingredients:['1 oz tequila','Ice'],steps:['Shake well & enjoy!']});
 assert.deepEqual(splitImageRecipe('INGREDIENTS: ½ cup orange liqueur\nIce'),{ingredients:['½ cup orange liqueur','Ice'],steps:[]});
 assert.deepEqual(splitImageRecipe('* 1 cup lemonade\n* 1/2 cup purée\n* 1/4 cup lime juice\n¢ Ice\nShake well & enjoy!'),
  {ingredients:['1 cup lemonade','1/2 cup purée','1/4 cup lime juice','Ice'],steps:['Shake well & enjoy!']});
 assert.deepEqual(splitImageRecipe('Lime\nIce\nmy recipe'),{ingredients:[],steps:[]});
});
test('only saves confirmed manual review on the exact saved linkless Pin and never invents directions',async()=>{
 const pin=await getImagePin(kv,'book',id);
 const input={title:'Strawberry Lemonade Margarita',ingredients:['1 ½ oz tequila','Ice'],steps:['Shake well & enjoy!'],confirmed:true};
 const result=verifiedImageRecipe(input,pin);
 assert.equal(result.photo,photo);assert.deepEqual(result.recipeCategory,['Beverages']);
 assert.deepEqual(result.steps,input.steps);assert.equal(result.saved,1777);
 assert.equal(verifiedImageRecipe({...input,title:'Pinterest Pin'},pin),null);
 assert.equal(verifiedImageRecipe({...input,confirmed:false},pin),null);
 assert.equal(verifiedImageRecipe({...input,steps:[]},pin),null);
 const note=verifiedImageRecipe({...input,steps:[],directionsAbsent:true},pin);
 assert.equal(note.directionsAbsent,true);assert.deepEqual(note.steps,[]);
 // An external page without a recipe may still have the recipe on its exact Pin photo.
 const external='https://recipes.test/post';
 assert.equal((await getImagePin(async()=>JSON.stringify({...saved,url:external,importReason:'no_complete_recipe'}),'book',id)).photo,photo);
 assert.equal(await getImagePin(async()=>JSON.stringify({...saved,url:external,importReason:'excluded_recipe'}),'book',id),null);
 assert.equal(await getImagePin(async()=>JSON.stringify({...saved,url:external,ingredients:['Ice'],steps:['Stir.']}),'book',id),null);
 assert.equal(await getImagePin(async()=>JSON.stringify({...saved,photo:'https://i.pinimg.com.example/photo.jpg'}),'book',id),null);
});
test('fixed Pin CDN image retrieval accepts JPEG only when bytes match, refusing URLs or markup',async()=>{
 const bytes=Buffer.from([0xff,0xd8,0xff,0x00]);
 const result=await readPinImage(photo,async(url,options)=>{
  assert.equal(url,photo);assert.equal(options.redirect,'error');
  return new Response(bytes,{headers:{'content-type':'image/jpeg'}});
 });
 assert.deepEqual(result.bytes,bytes);
 assert.equal(await readPinImage('https://elsewhere.example/photo.jpg',()=>assert.fail('not fetched')),null);
 assert.equal(await readPinImage(photo,async()=>new Response('<svg/>',{headers:{'content-type':'image/jpeg'}})),null);
});

test('a higher-resolution rendition uses only the same stable Pin asset hash and falls back to original',async()=>{
 const {readBestPinImage}=require('../lib/cookbook-pin-image');
 const source='https://i.pinimg.com/564x/ab/cd/ef/abcdef135790abcdef135790abcdef13.jpg';
 const paths=[];
 const result=await readBestPinImage(source,async value=>{
  paths.push(value);
  return paths.length===1?new Response(null,{status:404}):
   new Response(Buffer.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});
 });
 assert.deepEqual(paths,[source.replace('/564x/','/736x/'),source]);assert.equal(result.type,'image/jpeg');
});

test('only accesses the exact pending Pin in compatible legacy publisher-keyed records',async()=>{
 const source=new URL('https://www.recipes.example/old-source/');
 const pinId=createHash('sha256').update(page).digest('hex'),legacyId=createHash('sha256').update('recipes.example/old-source').digest('hex');
 const pending={...saved,url:source.href,importReason:'no_complete_recipe'};
 const records=new Map([[legacyId,pending]]);
 const read=async(_op,_key,key)=>records.has(key)?JSON.stringify(records.get(key)):null;
 assert.equal((await getImagePin(read,'book',id,source)).idHash,legacyId);
 records.set(pinId,{...saved,sourceKind:'pin-image',directionsAbsent:true,ingredients:['Ice'],steps:[]});
 assert.equal(await getImagePin(read,'book',id,source),null);
 records.delete(pinId);records.set(legacyId,{...pending,pinUrl:'https://www.pinterest.com/pin/9999/'});
 assert.equal(await getImagePin(read,'book',id,source),null);
});

test('visual-only save needs explicit review and category, keeps exact image, and cannot duplicate a saved visual card',async()=>{
 const pin=await getImagePin(kv,'book',id);
 const request={title:'Bacon-wrapped asparagus',visualOnly:true,category:'sides',confirmed:true};
 const recipe=verifiedImageRecipe(request,pin);
 assert.equal(recipe.photo,photo);assert.equal(recipe.pinUrl,page);
 assert.deepEqual(recipe.recipeCategory,['Sides']);assert.equal(recipe.visualOnly,true);
 assert.equal(recipe.ingredients,undefined);assert.equal(recipe.steps,undefined);
 assert.equal(verifiedImageRecipe({...request,category:undefined},pin),null);
 assert.equal(verifiedImageRecipe({...request,category:'all'},pin),null);
 assert.equal(verifiedImageRecipe({...request,confirmed:false},pin),null);
 assert.equal(verifiedImageRecipe({...request,steps:['Made up.']},pin),null);
 assert.equal(await getImagePin(async()=>JSON.stringify(recipe),'book',id),null);
});
