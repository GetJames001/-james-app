'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');

test('Regular Briefing hides only the transcript and Wall still shows the existing conversation',async()=>{
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');return res.end('<link rel="stylesheet" href="/styles.css"><main id="app"><section id="briefing" class="active"><button id="orb">James</button></section></main><script src="/voice-session.js"></script><script src="/wall-display.js"></script>');}
  if(!/^\/(styles\.css|voice-session\.js|wall-display\.js|realtime-coordinator\.mjs|conversation-bridge\.mjs|turn-timing\.mjs)$/.test(req.url)){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'application/javascript');
  res.end(fs.readFileSync(path.join(__dirname,'..',req.url.slice(1))));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch(process.env.JAMES_CHROMIUM?{executablePath:process.env.JAMES_CHROMIUM,args:['--no-sandbox','--no-zygote']}:{});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{
   window.trackStops=0;
   const scope={accountId:'test-account',conversationId:'test-conversation',generation:1};
   const track={enabled:true,stop(){window.trackStops++;}};
   const stream={getAudioTracks:()=>[track],getTracks:()=>[track]};
   window.JamesWakeListener={create(){return {pause:async()=>true,restore:async()=>true,snapshot:()=>({phase:'idle'})};}};
   const ui={prepareVoice:async()=>({scope,history:[],identityOwner:{current:()=>scope,snapshotIdentity:async()=>scope}}),verifyVoice:async()=>true,detachVoice(){},context:()=>({page:'briefing'}),rememberVoice:async()=>{}};
   class Peer{createDataChannel(){return window.fixtureChannel={readyState:'open',send(){},close(){}};}addTrack(){}createOffer(){return {sdp:'synthetic'};}setLocalDescription(){}setRemoteDescription(){}close(){}}
   window.voice=JamesVoiceSession.mount({ui,orb:document.querySelector('#orb'),Peer,setState(){},media:{getUserMedia:async()=>stream},fetcher:async()=>({ok:true,text:async()=>'synthetic'})});
   window.wall=JamesWallDisplay.mount({app:document.querySelector('#app'),voice:()=>window.voice,fetcher:async()=>({status:200}),wakeLock:null});
   void window.voice.start({prompt:'what is my next appointment',fromWake:true});
  });
  await page.waitForFunction(()=>!!window.fixtureChannel);
  assert.equal(await page.locator('.james-voice-panel').isHidden(),true);
  await page.evaluate(()=>window.fixtureChannel.onmessage({data:JSON.stringify({type:'session.created'})}));
  await page.waitForFunction(()=>!document.querySelector('.james-voice-panel').hidden);
  assert.equal(await page.locator('.james-voice-panel').getAttribute('data-compact'),'true');
  assert.equal(await page.locator('.james-voice-transcript').isHidden(),true);
  assert.equal(await page.getByRole('button',{name:'Mute microphone',exact:true}).isVisible(),true);
  assert.equal(await page.getByRole('button',{name:'Close voice',exact:true}).isVisible(),true);
  await page.evaluate(()=>window.voice.close('Connection interrupted.'));
  assert.equal(await page.locator('.james-voice-panel details').evaluate(e=>e.open),true);
  assert.equal(await page.getByRole('button',{name:'Reconnect to James'}).isVisible(),true);
  await page.getByRole('button',{name:'Dismiss',exact:true}).click();
  await page.evaluate(()=>window.wall.setMode('wall'));
  await page.getByRole('button',{name:'Explore',exact:false}).click();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('james:voice-transcript',{detail:{question:'What is next?',answer:'A test appointment.'}})));
  assert.equal(await page.locator('.wall-question').innerText(),'What is next?');
  assert.equal(await page.locator('.wall-answer').innerText(),'A test appointment.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
