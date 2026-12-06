'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readReviewedRecipeRows,readReviewedRecipeFiles,selectReadableRecipes,recipeStrength}=require('../magazine');
const a='https://www.pinterest.com/pin/123456/';
const b='https://www.pinterest.com/pin/123457/';
const photograph='https://i.pinimg.com/fixtures/drink.jpg';
const complete={title:'Fixture full recipe',url:'https://recipes.example/citrus/',publisher:'Fixture kitchen',
 pinUrl:a,photo:photograph,ingredients:['1 cup citrus juice'],steps:['Stir.']};
const partial={title:'Fixture image recipe',url:a,pinUrl:a,publisher:'Fixture image',photo:photograph,
 ingredients:['1 cup citrus juice','Ice'],steps:[],directionsAbsent:true,sourceKind:'pin-image',recipeCategory:['Beverages']};
test('reads up to 64 reviewed recipes while retaining one-record Files support',()=>{
 const pending={title:'Link',url:a,publisher:'Fixture',kind:'saved-pin',pinUrl:a};
 assert.deepEqual(readReviewedRecipeRows(complete),[complete]);
 assert.deepEqual(readReviewedRecipeRows(pending),[pending]);
 assert.deepEqual(readReviewedRecipeRows([complete,partial,null,{...partial,title:false},pending]),[complete,partial]);
 assert.equal(readReviewedRecipeRows(Array.from({length:64},()=>complete)).length,64);
 assert.deepEqual(readReviewedRecipeRows(Array.from({length:65},()=>complete)),[]);
 for(const row of [{...partial,steps:['not absent']},{...partial,pinUrl:b,ingredients:[null]},
  {...partial,url:'javascript:alert(1)'},{...partial,url:'https://user:password@recipes.example/secret'},
  {...partial,sourceKind:'incomplete-publisher'},{...partial,pinUrl:'https://elsewhere.test/no-pin'}]){
  assert.deepEqual(readReviewedRecipeRows([row]),[]);
 }
});
test('broken or oversized Files do not hide the other book recipes',async()=>{
 const files=[{name:'bulk.james-recipe.json',id:'group'}, {name:'bad.james-recipe.json',id:'broken'},
  {name:'other.json',id:'other'}, {name:'single.james-recipe.json',id:'single'},
  {name:'large.james-recipe.json',id:'large',size:1024*1024+1}];
 const rows=await readReviewedRecipeFiles(files,id=>{
  if(id==='group')return new Blob([JSON.stringify([complete,partial])]);
  if(id==='broken')return new Blob(['bad JSON']);
  if(id==='single')return new Blob([JSON.stringify(complete)]);
  return assert.fail('Irrelevant or oversized file was read.');
 });
 assert.deepEqual(rows,[complete,partial,complete]);
});
test('one Pin is represented once; confirmed full directions take precedence over an ingredients-only copy',()=>{
 const duplicate={...complete,title:'Repeat',url:complete.url+'?utm_source=pinterest'};
 const separate={...partial,pinUrl:b,url:b};
 const result=[...selectReadableRecipes([partial,complete,duplicate,separate]).values()];
 assert.deepEqual(result,[complete,separate]);
 assert.equal(recipeStrength(separate),1);
 assert.equal(recipeStrength(complete),2);
 assert.deepEqual(result[1].steps,[]);
 assert.equal(result[1].photo,photograph);
});
