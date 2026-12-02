(function(root){
 'use strict';
 const scenes={
  evening:'Waterfront evening',morning:'Waterfront morning',noon:'Waterfront noon',night:'Waterfront night',
  oceanfront:'Oceanfront Twilight', 'firelit-ocean':'Firelit Ocean', 'glass-coast':'Glass Coast', 'christmas-lodge':'Christmas Lodge', 'moonlit-forest':'Moonlit Forest Retreat', 'aurora-from-orbit':'Aurora from Orbit',
  beach:'Beach', 'corner-penthouse':'Corner Penthouse', 'fontainebleau-penthouse':'Fontainebleau Penthouse',
  'red-rock-terrace':'Red Rock Terrace', 'red-rock-snow':'Red Rock Snow', 'strip-terrace':'Strip Terrace',
  'winter-lodge':'Winter Lodge', 'winter-storm-penthouse':'Winter Storm Penthouse'
 };
 function mount({settingsButton,app,read=()=>({}),navigate=()=>{},voice=()=>root.jamesVoice,ask=request=>root.jamesConversationUI?.ask(request),fetcher=fetch,wakeLock=root.navigator?.wakeLock,storage,document=root.document,now=Date.now}={}){
  if(storage===undefined)try{storage=root.localStorage}catch{}
  let config={mode:'regular',dim:true,idle:60,scene:'evening',wake:false};try{const saved=JSON.parse(storage?.getItem('james:wall-display:v1')||'null');if(saved){config.mode=saved.mode==='wall'?'wall':'regular';config.dim=saved.dim!==false;config.idle=[30,60,180].includes(saved.idle)?saved.idle:60;config.scene=Object.hasOwn(scenes,saved.scene)?saved.scene:'evening';config.wake=saved.wake===true;}}catch{}
  const element=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;},button=(label,action)=>{const node=element('button',label);node.type='button';node.onclick=action;return node;};
  const settings=element('dialog');settings.className='wall-settings';settings.setAttribute('aria-label','James display settings');settings.append(element('h2','Display mode'));
  function choice(label,values,value,onchange){const wrap=element('label',label),select=element('select');select.setAttribute('aria-label',label);for(const [v,t] of values){const option=element('option',t);option.value=v;select.append(option);}select.value=String(value);select.onchange=()=>onchange(select.value);wrap.append(select);settings.append(wrap);return select;}
  const mode=choice('Display mode',[['regular','Regular'],['wall','Wall display']],config.mode,value=>void setMode(value));
  choice('Return to ambient after',[['30','30 seconds'],['60','1 minute'],['180','3 minutes']],config.idle,value=>{config.idle=Number(value);save();});
  choice('Ambient background',Object.entries(scenes),config.scene,value=>{config.scene=value;save();paint();});
  const dimLabel=element('label'),dim=element('input');dim.type='checkbox';dim.checked=config.dim;dim.onchange=()=>{config.dim=dim.checked;save();paint();};dimLabel.append(dim,document.createTextNode('Dim automatically from 8 PM to 7 AM'));settings.append(dimLabel);
  settings.append(element('p','Dimming changes the James display, not the tablet brightness. Room-light sensing is not connected. Wall mode keeps the app open; tablet/browser sleep, battery saving and sign-in limits still apply.'));
  const lockStatus=element('p'),wakeStatus=element('p');wakeStatus.setAttribute('role','status');lockStatus.setAttribute('role','status');
  const wakeButton=button('Enable Hey James',()=>void toggleWake());wakeButton.setAttribute('aria-pressed','false');const stopWake=button('Turn wake listening off',()=>{config.wake=false;save();void listener.disable();});const install=button('Download local speech pack',()=>void listener.install());install.hidden=true;
  const retryLock=button('Retry screen wake lock',()=>void acquireLock());
  retryLock.hidden=true;
  settings.append(lockStatus,retryLock,element('h3','Hey James'),element('p','Listen for “Hey James” while James is open, including on Daily Briefing. The browser must support on-device recognition. No room audio is sent to a cloud recognizer. After waking, the normal James conversation uses the existing voice service.'),wakeStatus,wakeButton,stopWake,install,button('Close settings',()=>settings.close()));document.body.append(settings);
  const ambient=element('section');ambient.className='wall-ambient';ambient.hidden=true;ambient.setAttribute('aria-label','James ambient wall display');
  const movie=element('video');movie.className='wall-scene-video';movie.defaultMuted=true;movie.muted=true;movie.loop=true;movie.playsInline=true;
  movie.setAttribute('aria-hidden','true');movie.onplaying=()=>{movie.dataset.playing='true';};movie.onpause=()=>{movie.dataset.playing='false';};movie.onerror=()=>{movie.dataset.playing='false';};
  const shade=element('div');shade.className='wall-scene-shade';shade.setAttribute('aria-hidden','true');
  const reducedMotion=root.matchMedia('(prefers-reduced-motion: reduce)');
  let motionSource='';
  function paintMotion(){
   const enabled=!disposed&&active&&!conversation&&!document.hidden&&!reducedMotion.matches;
   const clip=config.scene==='oceanfront'?'wall-oceanfront':config.scene;
   const source=enabled?'/assets/scenes/'+clip+'.mp4':'';
   if(source===motionSource)return;
   motionSource=source;movie.dataset.playing='false';movie.pause();
   if(source){movie.src=source;void movie.play().catch(()=>{});}
   else{movie.removeAttribute('src');movie.load();}
  }
  reducedMotion.addEventListener('change',paintMotion);
  const surface=element('div');surface.className='wall-surface';const top=element('div');top.className='wall-top';const brand=element('p','J A M E S'),clock=element('h1'),date=element('p'),weather=element('p'),mic=element('p');mic.setAttribute('role','status');mic.hidden=true;top.append(brand,clock,date,weather,mic);
  const tiles=element('div');tiles.className='wall-tiles';const today=button('Today',()=>wake('briefing')),explore=button('Explore',()=>{void listener.pause();showConversation();input.focus();}),reminders=button('Reminders',()=>wake('tasks'));const todayText=element('small'),reminderText=element('small');today.append(todayText);reminders.append(reminderText);explore.append(element('small','Ask, discover or pick up a conversation'));tiles.append(today,explore,reminders);
  const conversationPanel=element('section');conversationPanel.className='wall-conversation';conversationPanel.hidden=true;conversationPanel.setAttribute('aria-label','Conversation with James');
  const question=element('p'),answer=element('p','What can I help you with?');question.className='wall-question';answer.className='wall-answer';answer.setAttribute('aria-live','polite');
  const form=element('form'),input=element('input');input.type='text';input.maxLength=4000;input.placeholder='Ask James anything…';input.setAttribute('aria-label','Ask James in wall mode');const send=element('button','Send');send.type='submit';form.append(input,send);
  form.onsubmit=async event=>{event.preventDefault();const text=input.value.trim();if(!text||busy)return;showConversation();voice()?.close();busy=true;const ticket=++turn;question.textContent=text;answer.textContent='James is thinking…';input.value='';send.disabled=true;try{const result=await ask({text});if(ticket===turn&&conversation)answer.textContent=result?.status==='completed'?result.answer:result?.message||'James could not complete this request. Please try again.';}catch{if(ticket===turn&&conversation)answer.textContent='James could not connect. Please try again.';}finally{if(ticket===turn){busy=false;send.disabled=false;lastActivity=now();}}};
  conversationPanel.append(question,answer,form,button('Stop reply',()=>voice()?.stopReply?.()),button('Back to ambient',()=>{voice()?.close();enter();}));
  const talk=button('',()=>void wakeAndTalk());talk.className='wall-talk';talk.setAttribute('aria-label','Tap to talk to James');talk.title='Talk to James';const controls=element('div');controls.className='wall-controls';controls.append(talk,button('Display settings',showSettings),button('Regular mode',()=>void setMode('regular')));surface.append(controls,top,tiles,conversationPanel);ambient.append(movie,shade,surface);document.body.append(ambient);
  const back=button('Return to ambient',()=>{voice()?.close();enter();});back.className='wall-return';back.hidden=true;document.body.append(back);
  let conversation=false,busy=false,turn=0,voicePhase='idle',active=false,lastActivity=now(),lock=null,lockPending=false,lockVersion=0,lastRead=0,lastAuth=0,authPending=false,disposed=false,arming=false;
  function save(){try{storage?.setItem('james:wall-display:v1',JSON.stringify(config));}catch{}}
  const listener=root.JamesWakeListener.create({allowed:()=>!disposed&&!conversation&&!document.hidden&&!voice()?.active()&&!settings.open,onStatus:state=>{wakeStatus.textContent=state.message;if(!conversation){mic.hidden=state.phase!=='listening';mic.textContent='Listening for “Hey James”';}wakeButton.textContent=state.phase==='listening'?'Disable Hey James':'Enable Hey James';wakeButton.setAttribute('aria-pressed',String(state.phase==='listening'));install.hidden=state.phase!=='download_required';},onWake:prompt=>wakeAndTalk(prompt)});
  // Keep due reminders in the wall's layout while conversing, so they cannot cover Send.
  // Restore the same live node to its original host outside wall conversation mode.
  let dockedReminder=null,reminderHost=null,reminderNext=null;
  function placeReminders(){
   if(active&&conversation){
    const alerts=document.querySelector('.reminder-alerts');
    if(alerts&&alerts!==dockedReminder){
     dockedReminder=alerts;reminderHost=alerts.parentNode;reminderNext=alerts.nextSibling;
     surface.append(alerts);
    }
   }else if(dockedReminder){
    if(reminderHost?.isConnected)reminderHost.insertBefore(dockedReminder,reminderNext?.parentNode===reminderHost?reminderNext:null);
    dockedReminder=null;reminderHost=null;reminderNext=null;
   }
  }
  function paint(){placeReminders();const hour=new Date(now()).getHours(),night=config.dim&&(hour>=20||hour<7);document.body.dataset.wallMode=config.mode;document.body.dataset.wallAmbient=String(active);document.body.dataset.wallConversation=String(active&&conversation);conversationPanel.hidden=!conversation;tiles.hidden=conversation;surface.style.setProperty('--wall-brightness',night?'.38':'1');ambient.dataset.scene=config.scene;ambient.style.backgroundImage='url("/assets/scenes/'+config.scene+'.jpg")';paintMotion();}
  async function acquireLock(){if(config.mode!=='wall'||document.hidden||lock||lockPending)return;if(!wakeLock?.request){lockStatus.textContent='Keep-screen-awake is unavailable in this browser. Check tablet sleep settings.';return;}lockPending=true;const version=lockVersion;try{const requested=await wakeLock.request('screen');if(config.mode!=='wall'||document.hidden||version!==lockVersion){await requested.release();return;}lock=requested;retryLock.hidden=true;lockStatus.textContent='Screen wake lock active while James is visible.';requested.addEventListener('release',()=>{if(lock===requested){lock=null;retryLock.hidden=false;lockStatus.textContent='Screen wake lock released by the device. Tap Retry if needed.';}});}catch{retryLock.hidden=false;lockStatus.textContent='The device did not allow keeping the screen awake. Tap Retry or check tablet sleep settings.';}finally{lockPending=false;}}
  async function releaseLock(){lockVersion++;const current=lock;lock=null;if(current)try{await current.release();}catch{}}
  async function checkAuth(){if(authPending||config.mode!=='wall'||document.hidden)return;authPending=true;lastAuth=now();try{const response=await fetcher('/api/auth/session',{cache:'no-store',signal:AbortSignal.timeout(8000)});if([401,403].includes(response.status)){await listener.disable();voice()?.close();await releaseLock();ambient.replaceChildren(element('p','Sign in to continue using James.'));root.location.assign('/login');}}catch{mic.textContent='Connection could not be checked. Tap if voice does not connect.';}finally{authPending=false;}}
  function refresh(){if(config.mode!=='wall')return;const value=read(),current=new Date(now());clock.textContent=current.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});date.textContent=current.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});weather.hidden=!value.weather;weather.textContent=value.weather||'';todayText.textContent=value.nextAppointment?.startsWith('Calendar unavailable')?'Calendar unavailable':value.nextAppointment||'Open your Daily Briefing';const open=value.reminders?.items||[],due=open.filter(r=>Date.parse(r.dueAt)<=now());reminderText.textContent=due.length?due.length+' due · stays until handled':open.length?open[0].title+' · '+new Date(open[0].dueAt).toLocaleString():'No timed reminders';paint();}
  function enter(){if(config.mode!=='wall'||document.hidden||document.querySelector('dialog[open]')||voice()?.active())return;conversation=false;mic.hidden=true;busy=false;++turn;send.disabled=false;question.textContent='';answer.textContent='What can I help you with?';active=true;ambient.hidden=false;app.inert=true;app.setAttribute('aria-hidden','true');back.hidden=true;lastActivity=now();refresh();if(config.wake&&!arming)void listener.restore();}
  function wake(page){conversation=false;++turn;busy=false;send.disabled=false;active=false;ambient.hidden=true;app.inert=false;app.removeAttribute('aria-hidden');back.hidden=config.mode!=='wall';lastActivity=now();paint();if(page)navigate(page);if(config.wake&&!arming)void listener.restore();}
  function showConversation(){conversation=true;active=true;ambient.hidden=false;app.inert=true;app.setAttribute('aria-hidden','true');back.hidden=true;lastActivity=now();paint();}
  async function wakeAndTalk(prompt){
   if(disposed||document.hidden||settings.open)return;
   const released=await listener.pause();
   if(!released||disposed||document.hidden||settings.open||voice()?.active())return;
   if(active)showConversation();
   await voice()?.start(typeof prompt==='string'?{fromWake:true,prompt}:undefined);
  }
  async function toggleWake(){
   if(listener.snapshot().phase==='listening'){
    config.wake=false;
    await listener.disable();
   }else{
    arming=true;
    settings.close();
    enter();
    try{
     config.wake=await listener.enable();
     if(!config.wake&&!document.hidden&&!settings.open)settings.showModal();
    }finally{arming=false;}
   }
   save();
  }
  async function setMode(value){config.mode=value;mode.value=value;save();if(value==='wall'){await acquireLock();await checkAuth();settings.close();enter();}else{await releaseLock();wake();back.hidden=true;}paint();}
  function showSettings(){
   if(settings.open)return;
   settings.showModal();
   if(voice()?.active())voice().close();
   void listener.pause();
  }
  if(settingsButton)settingsButton.onclick=showSettings;settings.addEventListener('close',()=>{lastActivity=now();if(config.wake&&!arming)void listener.resume();});
  document.addEventListener('pointerdown',()=>{lastActivity=now();},{passive:true});document.addEventListener('keydown',()=>{lastActivity=now();});
  document.addEventListener('visibilitychange',()=>{paintMotion();if(document.hidden){void listener.pause();void releaseLock();}else{if(config.mode==='wall'){void acquireLock();void checkAuth();}if(config.wake&&!arming)void listener.resume();lastActivity=now();}});
  root.addEventListener('james:voice-state',event=>{voicePhase=event.detail?.phase||'listening';lastActivity=now();if(event.detail?.active){void listener.pause();if(conversation){mic.hidden=false;mic.textContent='James · '+voicePhase;}}else if(conversation){mic.hidden=!event.detail?.message;mic.textContent=event.detail?.message||'';}else if(config.wake&&!disposed&&!document.hidden&&!settings.open){void listener.resume();}});
  root.addEventListener('james:voice-transcript',event=>{if(!active||!conversation)return;question.textContent=event.detail?.question||'';answer.textContent=event.detail?.answer||'Listening…';lastActivity=now();});
  root.addEventListener('james:page-changed',()=>{if(active&&config.mode==='wall')wake();});
  let timer;function startTimer(){if(timer)return;timer=setInterval(()=>{if(disposed||config.mode!=='wall'||document.hidden)return;if(now()-lastRead>=10000){lastRead=now();refresh();}if(now()-lastAuth>=60000)void checkAuth();if(now()-lastActivity>=config.idle*1000){if(active&&conversation&&!busy&&!['connecting','thinking','speaking'].includes(voicePhase)){voice()?.close();enter();}else if(!active)enter();}},1000);}
  startTimer();root.addEventListener('pageshow',event=>{const restored=disposed||event.persisted;disposed=false;paintMotion();startTimer();if(!restored)return;if(config.mode==='wall'&&!document.hidden){void acquireLock();void checkAuth();}if(config.wake&&!document.hidden)void listener.restore();});
  root.addEventListener('pagehide',()=>{disposed=true;paintMotion();clearInterval(timer);timer=null;void listener.disable();voice()?.close();void releaseLock();});
  paint();if(config.mode==='wall')void setMode('wall');else if(config.wake&&!document.hidden)void listener.restore();
  return {pauseWake:()=>listener.pause(),showSettings,enter,wake,setMode,snapshot:()=>({mode:config.mode,ambient:active,conversation,wake:listener.snapshot(),screenAwake:!!lock})};
 }
 root.JamesWallDisplay={mount};
})(typeof window==='undefined'?globalThis:window);
