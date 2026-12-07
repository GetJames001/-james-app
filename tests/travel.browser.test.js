const {chromium}=require('playwright');
const fs=require('fs');
const assert=require('node:assert/strict');
require('node:test')('Travel opens a private link, saves and restores a dated itinerary at phone width', async()=>{
 const b=await chromium.launch(process.env.TEST_CHROMIUM_PATH?{executablePath:process.env.TEST_CHROMIUM_PATH,args:['--no-sandbox']}:{});
 try{
 const page=await b.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce'});
 await page.clock.setFixedTime(new Date('2098-12-25T12:00:00'));
 let saved;
 await page.route('https://test.invalid/**',async r=>{
 const u=new URL(r.request().url()),path=u.pathname.slice(1)||'index.html';
 if(path==='api/james/files'){
 const payload=r.request().postDataJSON();
 if(payload)saved={...payload,id:'abc',size:50};
 return r.fulfill({json:u.search?{file:saved}:{files:saved?[saved]:[]}});
 }
 if(!path.includes('..')&&fs.existsSync(path)&&fs.statSync(path).isFile())return r.fulfill({path});
 return r.fulfill({json:{}});
 });
 const stop = 'Leave the hotel after breakfast and continue along the river for an afternoon stop before reaching the last town.';
 await page.goto('https://test.invalid/#trip?title=Las+Vegas+to+Eugene&route=https%3A%2F%2Fdriveweatherapp.com%2Fdownload%3Fdata%3Dfixture&stop=Stay+overnight+in+Reno.&stop=Then+stop+in+Bend+for+three+hours.&start=2099-01-01&end=2099-01-02&stop='+encodeURIComponent(stop)+'&stop=The+original+Drive+Weather+route+shows+A+and+omits+B.');
 await page.getByRole('button',{name:'Save trip',exact:true}).click();
 await page.locator('#travelCards').getByText('Planned trips',{exact:true}).waitFor({state:'attached',timeout:4000});
 await page.locator('#tripPlaces a').first().waitFor();
 assert.deepEqual(await page.locator('#tripPlaces a').evaluateAll(nodes=>nodes.map(n=>n.querySelector('span').firstChild.textContent)),['Reno','Bend','Eugene']);
 await page.reload();
 await page.locator('#travelCards .trip-link').click();
 const paragraph=page.getByText(stop,{exact:true});
 for (const width of [360,390]) {
   await page.setViewportSize({width,height:844});
   const layout=await paragraph.evaluate(node=>{
     const range=document.createRange();
     range.selectNodeContents(node);
     const lines=Array.from(range.getClientRects());
     const card=node.closest('article');
     const style=getComputedStyle(card);
     const contentWidth=card.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
     return {width:contentWidth,firstLine:lines[0].width,lines:lines.length};
   });
   assert.ok(layout.firstLine > layout.width * 0.7, 'Itinerary text should use the card width');
   assert.ok(layout.lines > 1 && layout.lines < 10, 'A sentence should wrap naturally');
 }
 assert.equal(await page.getByText(/route shows A and omits B/i).count(),0);
 await page.evaluate(()=>window.jamesPageNow('briefing'));
 await page.locator('.intel-strip button.has-trip #briefingTravelStatus').waitFor({state:'visible'});
 assert.match(await page.locator('#briefingTravelStatus').textContent(),/Upcoming.*Jan 1/);
 const cards=await page.locator('.intel-strip > .intel-card').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));
 assert.equal(cards.length,4);
 assert.ok(cards.every(y=>Math.abs(cards[0]-y)<2));
 await page.locator('.intel-strip [data-action-page=travel]').click();
 await page.locator('#travelCards article, #travelCards a.trip-link').first().waitFor();
 if (await page.locator('#travelCards a.trip-link').count()) await page.locator('#travelCards a.trip-link').click();
 await page.locator('#travel.active article').waitFor();
 await page.evaluate(()=>window.jamesPageNow('briefing'));
 await page.locator('#quickCalendarNext').click();
 const dates=page.locator('#quickCalendarDays .trip-day');
 assert.deepEqual(await dates.evaluateAll(nodes=>nodes.map(n=>n.dataset.date)),['2099-01-01','2099-01-02']);
 await dates.last().click();
 await page.locator('#apptList a.trip-link').click();
 await page.locator('#travel.active article').waitFor();
 await page.reload();
 await page.locator('#travel.active article').waitFor();
 await page.locator('nav [data-page="briefing"]').click();
 assert.equal(new URL(page.url()).hash,'');
 await page.reload();
 await page.locator('#briefing.active .intel-strip button.has-trip').waitFor({state:'visible'});
 assert.equal(await page.locator('#travel.active').count(),0);
 }finally{await b.close();}
});

require('node:test')('Travel defaults to current and planned, with finished trips available only via their direct itinerary',async()=>{
 const b=await chromium.launch(process.env.TEST_CHROMIUM_PATH?{executablePath:process.env.TEST_CHROMIUM_PATH,args:['--no-sandbox']}:{});
 try{
  const page=await b.newPage({viewport:{width:390,height:844}, timezoneId:'America/Los_Angeles',reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2098-12-06T12:00:00-08:00'));
  const trips={
   chicago:{title:'Chicago trip',start:'2098-12-03',end:'2098-12-04',stops:['Arrive in Chicago']},
   drive:{title:'Driving trip',start:'2098-12-01',stops:['Take the scenic route'],mode:'driving'}
  };
  await page.route('https://test.invalid/**',async r=>{
   const u=new URL(r.request().url()),path=u.pathname.slice(1)||'index.html';
   if(path==='api/james/files'){
    const id=u.searchParams.get('id');
    return r.fulfill({json:id?{file:{id,name:id+'.james-trip.json',content:Buffer.from(JSON.stringify(trips[id])).toString('base64'),size:50}}:
      {files:Object.keys(trips).map(id=>({id,name:id+'.james-trip.json',size:50}))}});
   }
   if(!path.includes('..')&&fs.existsSync(path)&&fs.statSync(path).isFile())return r.fulfill({path});
   return r.fulfill({json:{}});
  });
  await page.goto('https://test.invalid/#travel');
  const list=page.locator('#travelCards');
  await list.getByText('No current or planned trips.').waitFor({timeout:8000});
  assert.equal(await list.getByText(/Chicago trip|Driving trip/).count(),0);
  assert.equal(await page.locator('#tripGuide').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Past trips',exact:true}).count(),0);
  await page.locator('nav [data-page="briefing"]').click();
  await page.locator('.intel-strip [data-action-page=travel]').click();
  await list.getByText('No current or planned trips.').waitFor({timeout:7000});
  await page.goto('https://test.invalid/#travel/chicago');
  await list.getByRole('heading',{name:'Chicago trip',exact:true}).waitFor({timeout:7000});
  assert.equal(await list.getByText('Driving trip',{exact:true}).count(),0);
  assert.equal(await page.locator('#tripGuide').isVisible(),false);
 }finally{await b.close();}
});
