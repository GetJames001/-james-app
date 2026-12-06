'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {verifiedImageRecipe}=require('../lib/cookbook-pin-image');
const asset={
 'review.js':'cookbook-pin-review.js',
 'app.js':'node_modules/tesseract.js/dist/tesseract.min.js',
 'worker.js':'node_modules/tesseract.js/dist/worker.min.js',
 'core.js':'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
 'eng.traineddata.gz':'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
};

for(const visualOnly of [false,true])test(visualOnly?'original Sides recipe card is saved without OCR or invented text':'on-device OCR saves one confirmed recipe in selected Beverages',async()=>{
 const executablePath=process.env.TEST_CHROMIUM_PATH;
 const browser=await chromium.launch(executablePath?{executablePath}:{});
 try{
  const page=await browser.newPage({viewport:{width:820,height:1180},reducedMotion:'reduce'});
  const source='https://www.pinterest.com/pin/123456/',photo='https://i.pinimg.com/fixtures/drink.jpg';
  let row={title:'Pinterest Pin',publisher:'Saved Pinterest Meals',url:source,pinUrl:source,photo,kind:'saved-pin',saved:777,importReason:'no_publisher_link'};
  const ocrAssets=new Set(),outside=new Set(),savePayloads=[];
  const real=process.env.TEST_PIN_IMAGE;
  const generated=real?fs.readFileSync(real):Buffer.from(await page.evaluate(()=>{
   const canvas=document.createElement('canvas');canvas.width=960;canvas.height=650;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,960,650);
   ctx.fillStyle='#151515';ctx.font='40px sans-serif';
   ['INGREDIENTS','1 oz tequila','1 cup lemonade','Ice','Shake well & enjoy!'].forEach((line,index)=>ctx.fillText(line,100,100+index*85));
   return canvas.toDataURL('image/jpeg').split(',')[1];
  }),'base64');
  const freshSignIn=process.env.TEST_PIN_IMAGE_FRESH_LOGIN==='1';
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.href===photo)return route.fulfill({contentType:'image/jpeg',body:generated});
   if(url.origin!=='https://test.invalid'){outside.add(url.hostname);return route.abort();}
   let pathname=url.pathname.slice(1)||'index.html';
   if(pathname==='login')pathname='login.html';
   if(pathname==='api/auth/login')return route.fulfill({json:{}});
   if(/^login-(poster|scene)-/.test(pathname))pathname='assets/scenes/'+pathname.slice(6);
   if(pathname==='login-art-dark.png')pathname='assets/welcome-dark.png';
   if(pathname==='login-art-light.png')pathname='assets/welcome-light.png';
   const ocr=pathname.match(/^api\/lifestyle\/cookbook-ocr\/(.+)$/);
   if(ocr){
    if(!asset[ocr[1]])return route.fulfill({status:404});
    ocrAssets.add(ocr[1]);
    return route.fulfill({path:path.resolve(asset[ocr[1]]),contentType:ocr[1].endsWith('.js')?'text/javascript':'application/octet-stream'});
   }
   if(pathname==='api/lifestyle/cookbook'){
    if(request.method()==='POST'){
     const input=request.postDataJSON();
     assert.equal(input.action,'save_pin_image_recipe');
     savePayloads.push(input);
     row=verifiedImageRecipe(input,{page:source,photo,saved:row});
     assert.ok(row);
     return route.fulfill({json:{status:'added'}});
    }
    if(url.searchParams.get('view')==='pin-image')return route.fulfill({contentType:'image/jpeg',body:generated});
    if(url.searchParams.get('view')==='discover')return route.fulfill({json:{status:'ready',items:[]}});
    return route.fulfill({json:{items:[row]}});
   }
   if(pathname==='api/james/files')return route.fulfill({json:{files:[]}});
   if(!pathname.includes('..')&&fs.existsSync(pathname)&&fs.statSync(pathname).isFile())return route.fulfill({path:pathname});
   return route.fulfill({json:{}});
  });
  await page.goto('https://test.invalid'+(freshSignIn?'/login':''));
  if(freshSignIn){
   await page.locator('#email').fill('fictional@example.test');
   await page.locator('#password').fill('fixture-password');
   await page.locator('#submitButton').click();
   await page.waitForFunction(()=>window.JamesPinRecipeReview && !document.querySelector('main[aria-label="Sign in to James"]'));
   await page.locator('#intro').waitFor({state:'hidden'});
  }
  await page.locator('nav [data-page=lifestyle]').click();
  await page.getByRole('button',{name:/Cooking & Recipes/}).click();
  await page.getByText('Pending Recipes (1)',{exact:true}).waitFor();
  assert.equal(ocrAssets.has('app.js'),false);
  await page.locator('#cookSavedPins summary').click();
  await page.getByRole('button',{name:'Review recipe photo'}).click();
  const dialog=page.getByRole('dialog',{name:'Review recipe photo'});
  const ingredients=dialog.getByLabel('Ingredients, one per line');
  const directions=dialog.getByLabel('Directions, one step per line');
  assert.equal(await ingredients.isVisible(),false);
  assert.equal(ocrAssets.has('app.js'),false);
  if(visualOnly){
   await dialog.getByLabel('Recipe title').fill('Fixture Bacon-Wrapped Asparagus');
   await dialog.getByLabel('Category').selectOption('sides');
   await dialog.getByLabel(/The ingredients and directions are readable/).check();
   await dialog.getByRole('button',{name:'Save original recipe card'}).click();
   await page.locator('#cookReader #bookPage h3').filter({hasText:'Fixture Bacon-Wrapped Asparagus'}).waitFor();
   assert.equal(await page.locator('#cookReader [data-cook-category=sides]').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('#cookReader #bookPhoto').getAttribute('src'),photo);
   assert.equal(await page.getByRole('button',{name:'Cook with James'}).isDisabled(),true);
   assert.equal(await page.locator('#bookPage').getByRole('link',{name:'Open original Pin'}).getAttribute('href'),source);
   assert.equal(savePayloads.length,1);assert.equal(row.visualOnly,true);assert.equal(row.ingredients,undefined);assert.equal(row.steps,undefined);
   assert.equal(ocrAssets.has('app.js'),false);
   await page.locator('#cookReader').evaluate(dialog=>dialog.close());
   await page.getByText('Pending Recipes (0)',{exact:true}).waitFor();
   return;
  }
  await dialog.getByRole('button',{name:'Enter ingredients and directions instead'}).click();
  await dialog.getByText('Text read from the image',{exact:true}).waitFor({timeout:45000});
  assert.match(await ingredients.inputValue(),/tequila/i);
  assert.match(await directions.inputValue(),/shake well/i);
  assert.equal(await dialog.getByLabel('Recipe title').inputValue(),'');
  assert.equal(savePayloads.length,0);
  const title=real?'Strawberry Lemonade Margarita':'Fixture Lemonade Cocktail';
  await dialog.getByLabel('Recipe title').fill(title);
  await dialog.getByLabel('Category').selectOption('beverages');
  if(real){
   // Compare the OCR draft with the printed amounts, as the user would.
   await ingredients.fill((await ingredients.inputValue()).replace(/^.*oz tequila.*$/mi,'1 1/2 oz tequila').replace(/^.*Agave syrup.*$/mi,'Agave syrup (optional)'));
  }
  await dialog.getByLabel('I checked the quantities and directions against the Pin.').check();
  await dialog.getByRole('button',{name:'Save transcribed recipe'}).click();
  await page.locator('#cookReader #bookPage h3').filter({hasText:title}).waitFor();
  assert.equal(await page.locator('#cookReader [data-cook-category=beverages]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#cookReader #bookPhoto').getAttribute('src'),photo);
  assert.equal(await page.locator('#cookReader #bookPage ol li').count(),row.steps.length);
  assert.equal(savePayloads.length,1);assert.equal(row.saved,777);
  if(real)assert.ok(row.ingredients.includes('1 1/2 oz tequila'));
  assert.deepEqual([...ocrAssets].sort(),Object.keys(asset).sort());
  assert.equal([...outside].some(host=>/jsdelivr|tessdata/i.test(host)),false);
 }finally{await browser.close();}
});

test('removes only the confirmed Pending photo and preserves saved recipes after refresh',async()=>{
 const executablePath=process.env.TEST_CHROMIUM_PATH;
 const browser=await chromium.launch(executablePath?{executablePath}:{});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const urls=['https://www.pinterest.com/pin/123456/','https://www.pinterest.com/pin/98765/'];
  const items=urls.map((url,i)=>({title:['Patio bench','Honey Lime Chicken'][i],publisher:'Pinterest',url,pinUrl:url,kind:'saved-pin',photo:'https://i.pinimg.com/fixtures/pin.jpg',importReason:'no_publisher_link'}));
  let removed=false,writes=0;
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!=='https://test.invalid')return route.abort();
   const p=url.pathname.slice(1)||'index.html';
   if(p==='api/lifestyle/cookbook'){
    if(request.method()==='POST'){
     assert.deepEqual(request.postDataJSON(),{action:'hide_pending_pin',pin:'123456',source:urls[0]});
     writes++;removed=true;
     return route.fulfill({json:{status:'hidden'}});
    }
    if(url.searchParams.get('view')==='discover')return route.fulfill({json:{status:'ready',items:[]}});
    return route.fulfill({json:{items:removed?items.slice(1):items}});
   }
   if(p==='api/james/files')return route.fulfill({json:{files:[]}});
   if(!p.includes('..')&&fs.existsSync(p)&&fs.statSync(p).isFile())return route.fulfill({path:p});
   return route.fulfill({json:{}});
  });
  async function openBook(){
   await page.locator('nav [data-page=lifestyle]').click();
   await page.getByRole('button',{name:/Cooking & Recipes/}).click();
   await page.locator('#cookSavedPins summary').click();
  }
  await page.goto('https://test.invalid');await openBook();
  await page.getByText('Pending Recipes (2)',{exact:true}).waitFor();
  const button=page.getByRole('button',{name:'Remove from Pending: Patio bench'});
  page.once('dialog',dialog=>dialog.dismiss());
  await button.click();
  assert.equal(writes,0);
  page.once('dialog',dialog=>dialog.accept());
  await button.click();
  await page.getByText('Pending Recipes (1)',{exact:true}).waitFor();
  assert.equal(writes,1);
  assert.equal(await button.count(),0);
  await page.getByRole('link',{name:'Honey Lime Chicken'}).waitFor();
  await page.reload();await openBook();
  await page.getByText('Pending Recipes (1)',{exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Patio bench'}).count(),0);
  await page.getByRole('link',{name:'Honey Lime Chicken'}).waitFor();
 }finally{await browser.close();}
});

test('Check Pending Recipes imports linked recipes and reports only still-visible pending after deduplication',async()=>{
 const executablePath=process.env.TEST_CHROMIUM_PATH;
 const browser=await chromium.launch(executablePath?{executablePath}:{});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const page=await context.newPage();
  const previous='https://www.pinterest.com/pin/123456/',fresh='https://www.pinterest.com/pin/123457/';
  const oldRow={title:'Replaced photo',publisher:'Pinterest',url:previous,pinUrl:previous,kind:'saved-pin',importReason:'no_publisher_link'};
  const oldComplete={title:'Already saved from another version',publisher:'Fixture',url:'https://example.test/already',pinUrl:previous,ingredients:['Rice'],steps:['Cook it.']};
  const newComplete={title:'Fresh test recipe',publisher:'Fixture',url:'https://example.test/new',pinUrl:fresh,ingredients:['1 cup rice'],steps:['Cook the rice.']};
  let imported=false,writes=0;
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin==='https://aaru-working-review.aglow-ox-8353.chatgpt.site'&&url.pathname==='/wardrobe/recipe-board'){
    return route.fulfill({contentType:'text/html',body:'<script>opener.postMessage('+JSON.stringify({type:'james-recipe-board',links:[newComplete.url],pins:[{url:previous},{url:fresh,recipeSource:newComplete.url}]})+',"https://test.invalid");window.close()</script>'});
   }
   if(url.origin!=='https://test.invalid')return route.abort();
   const p=url.pathname.slice(1)||'index.html';
   if(p==='api/lifestyle/cookbook'){
    if(request.method()==='POST'){
     const input=request.postDataJSON();if(input.pin.url===previous)return route.fulfill({json:{status:'pending'}});
     assert.equal(input.pin.url,fresh);writes++;const status=imported?'existing':'added';imported=true;return route.fulfill({json:{status}});
    }
    if(url.searchParams.get('view')==='discover')return route.fulfill({json:{status:'ready',items:[]}});
    return route.fulfill({json:{items:[oldRow,oldComplete,...(imported?[newComplete]:[])]}});
   }
   if(p==='api/james/files')return route.fulfill({json:{files:[]}});
   if(!p.includes('..')&&fs.existsSync(p)&&fs.statSync(p).isFile())return route.fulfill({path:p});
   return route.fulfill({json:{}});
  });
  await page.goto('https://test.invalid');await page.locator('nav [data-page=lifestyle]').click();
  await page.getByRole('button',{name:/Cooking & Recipes/}).click();
  await page.getByText('Pending Recipes (0)',{exact:true}).waitFor();
  const button=page.getByRole('button',{name:'Check Pending Recipes',exact:true});
  await button.click();
  await page.getByText('1 full recipe added 0 pending.',{exact:true}).waitFor();
  await page.getByText('4 recipes',{exact:true}).waitFor();
  await button.click();
  await page.getByText('No new recipes. 0 pending.',{exact:true}).waitFor();
  await page.getByText('4 recipes',{exact:true}).waitFor();
  assert.equal(writes,2);
 }finally{await browser.close();}
});
