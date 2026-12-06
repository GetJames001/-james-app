'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');

test('Cookbook opens reviewed array and legacy single, hides resolved duplicate Pin, and keeps real image with no made-up directions',async()=>{
 const executablePath=process.env.TEST_CHROMIUM_PATH;
 const browser=await chromium.launch(executablePath?{executablePath}:{});
 try{
  const page=await browser.newPage({viewport:{width:820,height:1180},reducedMotion:'reduce'});
  const first='https://www.pinterest.com/pin/123456/', second='https://www.pinterest.com/pin/123457/';
  const photo='https://i.pinimg.com/fixtures/drink.jpg';
  const item={title:'Fixture ingredients-only drink',publisher:'Fixture image',pinUrl:first,url:first,
   sourceKind:'pin-image',recipeCategory:['Beverages'],directionsAbsent:true,
   photo,ingredients:['Juice','Ice'],steps:[]};
  const single={title:'Fixture single-file dessert',publisher:'Fixture kitchen',url:'https://recipes.test/dessert/',
   recipeCategory:['Desserts'],ingredients:['Fruit'],steps:['Serve cold.']};
  const suggestion={...item,title:'Portrait publisher preview',url:'https://recipes.test/preview/',steps:['Shake.']};
  const presets=[
   {...item,title:'A duplicate already in Files',kind:'saved-pin',ingredients:undefined,steps:undefined},
   {title:'External card pending',url:'https://recipes.test/article/',pinUrl:second,photo,publisher:'Fixture Pins',
    kind:'saved-pin',importReason:'no_complete_recipe'}
  ];
  const files=[
   {id:'a',name:'bundle.james-recipe.json',type:'application/json',lastModified:123,content:Buffer.from(JSON.stringify([item,null,item])).toString('base64')},
   {id:'b',name:'single.james-recipe.json',type:'application/json',lastModified:123,content:Buffer.from(JSON.stringify(single)).toString('base64')},
   {id:'c',name:'broken.james-recipe.json',type:'application/json',lastModified:123,content:Buffer.from('not valid json').toString('base64')}
  ];
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.href===photo)return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="1000"><path fill="red" d="M0 0h400v50H0z"/><path fill="blue" d="M0 950h400v50H0z"/></svg>'});
   if(url.origin!=='https://test.invalid')return route.abort();
   const pathname=url.pathname.slice(1)||'index.html';
   if(pathname==='api/lifestyle/cookbook'){
    if(url.searchParams.get('view')==='discover')return route.fulfill({json:{status:'ready',items:[suggestion]}});
    if(request.method()==='POST')return route.fulfill({json:{status:'pending'}});
    return route.fulfill({json:{items:presets}});
   }
   if(pathname==='api/lifestyle/cookbook-ocr/review.js')return route.fulfill({path:'cookbook-pin-review.js',contentType:'text/javascript'});
   if(pathname==='api/james/files'){
    const id=url.searchParams.get('id');
    return route.fulfill({json:id?{file:files.find(file=>file.id===id)}:{files:files.map(({content,...metadata})=>metadata)}});
   }
   if(!pathname.includes('..')&&fs.existsSync(pathname)&&fs.statSync(pathname).isFile())return route.fulfill({path:pathname});
   return route.fulfill({json:{}});
  });
  await page.goto('https://test.invalid');
  await page.locator('nav [data-page=lifestyle]').click();
  await page.getByRole('button',{name:/Cooking & Recipes/}).click();
  await page.getByText('Pending Recipes (1)',{exact:true}).waitFor();
  await page.locator('#cookSavedPins summary').click();
  await page.getByText('External card pending',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Review recipe photo'}).count(),1);
  assert.equal(await page.getByText('A duplicate already in Files',{exact:true}).count(),0);
  await page.locator('#cookbookCover').click();
  await page.getByRole('button',{name:'Beverages',exact:true}).click();
  assert.equal(await page.locator('#bookPage h3').textContent(),item.title);
  const bookPhoto=page.locator('#bookPhoto');
  assert.equal(await bookPhoto.getAttribute('src'),photo);
  await bookPhoto.evaluate(img=>img.decode());
  const fit=locator=>locator.evaluate(img=>{
   const css=getComputedStyle(img),bounds=img.getBoundingClientRect();
   return {mode:css.objectFit,center:css.objectPosition,height:bounds.height,naturalHeight:img.naturalHeight};
  });
  const tablet=await fit(bookPhoto);
  assert.deepEqual([tablet.mode,tablet.center,tablet.naturalHeight],['contain','50% 50%',1000]);
  assert.ok(tablet.height>=480&&tablet.height<=680);
  await page.setViewportSize({width:390,height:844});
  const mobile=await fit(bookPhoto);
  assert.deepEqual([mobile.mode,mobile.center,mobile.naturalHeight],['contain','50% 50%',1000]);
  assert.ok(mobile.height>=420&&mobile.height<=510);
  assert.equal(await page.getByRole('button',{name:'Cook with James'}).isDisabled(),true);
  assert.equal(await page.getByText('No directions printed on this Pin.',{exact:true}).count(),1);
  assert.equal(await page.locator('#bookPage ol li').count(),0);
  await page.getByRole('button',{name:'Desserts',exact:true}).click();
  assert.equal(await page.locator('#bookPage h3').textContent(),single.title);
  assert.equal(await page.getByRole('button',{name:'Cook with James'}).isEnabled(),true);
  assert.equal(await bookPhoto.isVisible(),false,'recipe with no publisher photo must not show a stale card');
  await page.locator('#cookReader').evaluate(dialog=>dialog.close());
  await page.getByRole('button',{name:'Portrait publisher preview',exact:true}).click();
  const preview=page.locator('.recipe-preview img');
  await preview.evaluate(img=>img.decode());
  const previewFit=await fit(preview);
  assert.deepEqual([previewFit.mode,previewFit.center,previewFit.naturalHeight],['contain','50% 50%',1000]);
  assert.ok(previewFit.height>=500&&previewFit.height<=575);
 }finally{await browser.close();}
});
