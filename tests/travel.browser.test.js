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
  page.setDefaultTimeout(5000);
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
  await page.locator('nav [data-page="appointments"]').click();
  await page.locator('#appointmentsDate').fill('2098-12-03');
  await page.locator('#apptList a.trip-link').click();
  await list.getByRole('heading',{name:'Chicago trip',exact:true}).waitFor({timeout:7000});
  assert.equal(await list.getByText('Driving trip',{exact:true}).count(),0);
  assert.equal(await page.locator('#tripWeather').isVisible(),false);
  assert.match(await page.locator('#tripGuideTitle').textContent(),/Chicago/);
 }finally{await b.close();}
});

require('node:test')('Travel switches between destination photos and dates without showing stale data',async()=>{
 const b=await chromium.launch(process.env.TEST_CHROMIUM_PATH?{executablePath:process.env.TEST_CHROMIUM_PATH,args:['--no-sandbox']}:{});
 try {
  const page=await b.newPage({viewport:{width:390,height:844}, timezoneId:'America/Los_Angeles',reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2098-12-06T12:00:00-08:00'));
  const trips={
   chicago:{title:'Chicago trip',start:'2098-12-07',end:'2098-12-08',stops:['Chicago']},
   la:{title:'Los Angeles trip',destinationCity:'Los Angeles',destinationState:'CA',destinationZip:'90012',start:'2098-12-09',stops:['Los Angeles']},
   boise:{title:'Trip to Boise',start:'2098-12-10',stops:['Boise']}
  };
  const forecasts=[];
  await page.route('https://test.invalid/**',async r=>{
    const u=new URL(r.request().url()),path=u.pathname.slice(1)||'index.html';
    if(path==='api/james/files'){
      const id=u.searchParams.get('id');
      return r.fulfill({json:id?{file:{id,name:id+'.james-trip.json',content:Buffer.from(JSON.stringify(trips[id])).toString('base64'),size:50}}:
        {files:Object.keys(trips).map(id=>({id,name:id+'.james-trip.json',size:50}))}});
    }
    if(path==='api/lifestyle/feed'){
      const city=u.searchParams.get('city')||'';
      const name=city.includes('Chicago')?'Chicago':city.includes('Los Angeles')?'Los Angeles':null;
      const title=name==='Chicago'?'Millennium Park':'Griffith Observatory';
      const imageUrl='https://upload.wikimedia.org/fixture/'+encodeURIComponent(title)+'.jpg';
      const photo={title,imageUrl,sourceUrl:'https://commons.wikimedia.org/wiki/File:Fixture.jpg',credit:'Fixture image credit',license:'CC BY'};
      return r.fulfill({json:name?{destination:name,cover:photo,items:[photo]}:{destination:null,cover:null,items:[]}});
    }
    if(path==='api/travel/forecast'){
      const [location,date,zip]=['location','date','postalCode'].map(k=>u.searchParams.get(k));
      forecasts.push([location,date,zip]);
      return r.fulfill({json:{status:'ready',date,location:{name:location,region:''},values:{weather_code:0,temperature_2m_max:60},units:{temperature_2m_max:'°F'}}});
    }
    if(!path.includes('..')&&fs.existsSync(path)&&fs.statSync(path).isFile())return r.fulfill({path});
    return r.fulfill({json:{}});
  });
  await page.route('https://upload.wikimedia.org/**',r=>r.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path d="M0 0h8v8H0z"/></svg>'}));
  await page.goto('https://test.invalid/#travel');
  await page.locator('#tripPlaces').getByRole('link',{name:/Millennium Park/}).waitFor();
  assert.match(await page.locator('.travel-feature').getAttribute('style'),/Millennium%20Park/);
  await page.locator('#tripWeather').getByText(/High 60°F/).waitFor();
  await page.locator('#travelCards a').filter({hasText:'Los Angeles trip'}).click();
  await page.locator('#tripPlaces').getByRole('link',{name:/Griffith Observatory/}).waitFor();
  assert.match(await page.locator('.travel-feature').getAttribute('style'),/Griffith%20Observatory/);
  await page.locator('#tripWeather').getByText(/Los Angeles, CA.*Dec 9/).waitFor();
  const count=forecasts.length;
  await page.getByRole('button',{name:'Update weather',exact:true}).click();
  await page.locator('#tripWeather').getByText(/Los Angeles, CA.*Dec 9/).waitFor();
  assert.equal(forecasts.length,count+1);
  await page.locator('#travelCards a').filter({hasText:'Trip to Boise'}).click();
  await page.locator('#tripPlaces').getByRole('link',{name:/Explore Boise/}).waitFor();
  assert.ok(!(await page.locator('.travel-feature').getAttribute('style'))?.includes('--trip-cover'));
  assert.equal(await page.locator('#tripPlaces img').count(),0);
  assert.ok(forecasts.some(args=>JSON.stringify(args)===JSON.stringify(['Chicago, IL','2098-12-07',null])));
  assert.ok(forecasts.some(args=>JSON.stringify(args)===JSON.stringify(['Los Angeles, CA','2098-12-09','90012'])));
 } finally {await b.close();}
});
