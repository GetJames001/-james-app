'use strict';
(function(root){
 const prefix='/api/lifestyle/cookbook-ocr';
 let engine,active=false;
 function loadEngine(){
  if(root.Tesseract?.createWorker)return Promise.resolve(root.Tesseract);
  if(!engine)engine=new Promise((resolve,reject)=>{
   const script=document.createElement('script');script.src=prefix+'/app.js';
   script.onload=()=>root.Tesseract?.createWorker?resolve(root.Tesseract):reject(Error('OCR unavailable'));
   script.onerror=()=>reject(Error('OCR unavailable'));document.head.append(script);
  }).catch(error=>{engine=null;throw error;});
  return engine;
 }
 function splitImageRecipe(text){
  const result={ingredients:[],steps:[]};
  let section=null;
  const lines=String(text||'').split(/\r?\n/).slice(0,180);
  const action=/^(?:shake|stir|blend|pour|muddle|garnish|serve|mix|combine|strain|top)\b[ .!&a-z]/i;
  for(const raw of lines){
   const line=raw.trim();if(!line)continue;
   const header=/^(ingredients?|directions?|instructions?|method|preparation|how to make)(?:\s*:\s*(.*)|\s*)$/i.exec(line);
   if(header){
    section=/^ingredient/i.test(header[1])?'ingredients':'steps';
    if(header[2]?.trim())result[section].push(header[2].trim());
   }else if(section){
    // Recognize a clear imperative sentence after listed ingredients. Do
    // not invent an instruction for a pin that stops after its ingredients.
    if(section==='ingredients'&&action.test(line))section='steps';
    result[section].push(line);
   }
  }
  if(!result.ingredients.length){
   // Some picture cards have no recognizable heading. Only propose a
   // compact, measured ingredient cluster backed by an explicit instruction.
   const measured=/^(?:\d+(?:\s*[.,]\s*\d+)?(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞])\s*(?:oz|ml|cl|cups?|tablespoons?|teaspoons?|tbsp|tsp|dashes?|drops?)\b/i;
   const bullet=/^\s*[+•*·▪◦¢°–—-]+\s*/;
   let group=[];
   for(const raw of lines){
    const line=raw.trim(),without=line.replace(bullet,'').trim();
    if(action.test(without)&&group.filter(item=>measured.test(item)).length>=3){
     return {ingredients:group,steps:[without]};
    }
    if(without&&(bullet.test(line)||measured.test(without))){
     group.push(without);if(group.length>16)group.shift();
    }else if(group.length&&line){
     group=[]; // do not carry unrelated text between the cluster and instruction
    }
   }
  }
  return result;
 }
 async function cropOverlay(image){
  await image.decode();
  const width=image.naturalWidth,height=image.naturalHeight;
  if(width<350||height<500||height/width<1.25)return null;
  // A common drink-card layout has small text over the lower center.
  // Recognition may use this crop; never replace the original photo.
  const sw=Math.round(width*.505),sh=Math.round(height*.346),
      sx=Math.round(width*.25),sy=Math.round(height*.616);
  const canvas=document.createElement('canvas');
  canvas.width=Math.min(1800,sw*3);canvas.height=Math.min(2400,sh*3);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),hist=new Uint32Array(256);
  for(let i=0;i<pixels.data.length;i+=4)hist[pixels.data[i+2]]++;
  const tail=canvas.width*canvas.height*.01;
  let low=0,high=255,count=0;
  while(low<254&&(count+=hist[low])<tail)low++;
  count=0;while(high>1&&(count+=hist[high])<tail)high--;
  if(high-low<5)return null;
  for(let i=0;i<pixels.data.length;i+=4){
   const gray=255-Math.min(255,Math.max(0,Math.round((pixels.data[i+2]-low)*255/(high-low))));
   pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=gray;
  }
  ctx.putImageData(pixels,0,0);
  return new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
 }
 const tag=(name,label)=>{const el=document.createElement(name);el.textContent=label;return el;};
 const field=(label,input)=>{const wrapper=tag('label',label);wrapper.append(input);return wrapper;};
 async function open(item,onSave){
  const pin=/^https:\/\/www\.pinterest\.com\/pin\/(\d{1,30})\/$/.exec(item?.pinUrl||'')?.[1];
  if(active||!pin||!item.photo||item.importReason==='excluded_recipe')return;
  active=true;
  const source=item.url===item.pinUrl?null:item.url;
  const imageUrl='/api/lifestyle/cookbook?'+new URLSearchParams({view:'pin-image',pin,...(source?{source}:{})});
  const dialog=tag('dialog','');dialog.className='recipe-preview pin-recipe-review';
  dialog.setAttribute('aria-label','Review recipe photo');
  const image=tag('img','');image.src=imageUrl;image.alt='Original saved Pinterest recipe image';
  const status=tag('p','If you can read the ingredients and directions on the photo, save the original card. No typing needed for the recipe itself.');status.setAttribute('role','status');
  const raw=tag('details',''),rawText=tag('pre','');
  raw.hidden=true;raw.append(tag('summary','Text read from the image'),rawText);
  const form=tag('form',''),title=tag('input',''),ingredients=tag('textarea',''),steps=tag('textarea',''),confirm=tag('input',''),noDirections=tag('input','');
  title.type='text';title.maxLength=160;title.value=/^(?:pinterest pin|saved recipe pin|pin)$/i.test(String(item.title||'').trim())?'':item.title||'';title.required=true;
  ingredients.rows=6;steps.rows=6;ingredients.required=true;steps.required=true;
  confirm.type='checkbox';confirm.required=true;noDirections.type='checkbox';
  const category=tag('select','');category.required=true;
  for(const [value,label] of [['','Choose a category'],['entrees','Entrées'],['sides','Sides'],['desserts','Desserts'],['beverages','Beverages'],['other','Other']]){
   const option=tag('option',label);option.value=value;category.append(option);
  }
  const save=tag('button','Save original recipe card'),close=tag('button','Close'),edit=tag('button','Enter ingredients and directions instead');
  const visualConfirm='The ingredients and directions are readable on this card, and it contains no scallops.';
  const textConfirm='I checked the quantities and directions against the Pin.';
  const confirmLabel=field(visualConfirm,confirm);
  const original=tag('a','Open original Pin');original.href=item.pinUrl;original.target='_blank';original.rel='noopener noreferrer';
  const draft=tag('div','');draft.hidden=true;
  save.type='submit';save.disabled=true;close.type='button';edit.type='button';
  const controls=tag('div','');controls.className='mag-bar';controls.append(save,close);
  draft.append(raw,field('Ingredients, one per line',ingredients),field('Directions, one step per line',steps),
   field('No directions are printed on this Pin.',noDirections));
  ingredients.disabled=true;steps.disabled=true;noDirections.disabled=true;
  form.append(field('Recipe title',title),field('Category',category),draft,confirmLabel,controls);
  dialog.append(tag('h3','Review recipe photo'),status,image,original,form,edit);document.body.append(dialog);
  let worker=null,closed=false,timer,reading=false,editMode=false,attempted=false,photoReady=false;
  const edited=new Set();
  for(const input of [ingredients,steps,title])input.addEventListener('input',()=>{edited.add(input);confirm.checked=false;});
  noDirections.addEventListener('change',()=>{
   steps.required=!noDirections.checked;steps.disabled=noDirections.checked;confirm.checked=false;
  });
  const stop=async()=>{if(worker){const instance=worker;worker=null;await instance.terminate().catch(()=>{});}};
  dialog.addEventListener('close',()=>{closed=true;active=false;clearTimeout(timer);void stop();dialog.remove();},{once:true});
  close.onclick=()=>dialog.close();
  form.onsubmit=async event=>{
   event.preventDefault();
   if(!confirm.checked||(!editMode&&!photoReady))return;
   const list=input=>input.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
   save.disabled=true;
   try{
    const response=await fetch('/api/lifestyle/cookbook',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'save_pin_image_recipe',pin,source,title:title.value,category:category.value,confirmed:true,...(editMode?{ingredients:list(ingredients),steps:noDirections.checked?[]:list(steps),directionsAbsent:noDirections.checked}:{visualOnly:true})})});
    if(!response.ok)throw Error(response.status===422?'This recipe matches an excluded ingredient.':'');
    dialog.close();await onSave();
   }catch(error){if(!closed){status.textContent=error.message==='This recipe matches an excluded ingredient.'?error.message:'The recipe could not be saved. Check your entries or reopen the Pending Pin.';save.disabled=!editMode&&!photoReady;}}
  };
  dialog.showModal();
  const unreadable=()=>{
   if(closed||!reading)return;
   reading=false;if(editMode)status.textContent='James could not read this image reliably. Copy only text you can see. Leave it pending if a quantity or step is missing.';
   void stop();
  };
  void image.decode().then(()=>{
   if(!closed){photoReady=true;save.disabled=false;}
  }).catch(()=>{
   if(!closed){image.hidden=true;status.textContent='The saved image could not be opened in James. Open the original Pin for reference.';}
  });
  edit.onclick=()=>{
   editMode=!editMode;draft.hidden=!editMode;
   ingredients.disabled=!editMode;steps.disabled=!editMode||noDirections.checked;noDirections.disabled=!editMode;
   confirm.checked=false;confirmLabel.firstChild.textContent=editMode?textConfirm:visualConfirm;
   save.textContent=editMode?'Save transcribed recipe':'Save original recipe card';
   save.disabled=!editMode&&!photoReady;
   edit.textContent=editMode?'Use original card only':'Enter ingredients and directions instead';
   if(!editMode){status.textContent='If you can read the ingredients and directions on the photo, save the original card.';return;}
   if(attempted){status.textContent='Check any draft against the original photo before saving.';return;}
   attempted=true;void readPhoto();
  };
  async function readPhoto(){
  reading=true;status.textContent='Reading the saved Pin on this device…';
  timer=setTimeout(unreadable,60000);
  try{
   const tesseract=await loadEngine();
   if(closed||!reading)return;
   worker=await tesseract.createWorker('eng',1,{
    workerPath:prefix+'/worker.js',corePath:prefix+'/core.js',langPath:prefix,workerBlobURL:false,
    errorHandler:()=>{}
   });
   if(closed||!reading){await stop();return;}
   await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
   let {data}=await worker.recognize(imageUrl);
   if(closed||!reading)return;
   let text=String(data.text||'').slice(0,12000).trim(),parts=splitImageRecipe(text);
   if(parts.ingredients.length<4||!parts.steps.length||data.confidence<75){
    const crop=await cropOverlay(image).catch(()=>null);
    if(crop&&!closed&&reading){
     const cropped=(await worker.recognize(crop)).data;
     const altered=String(cropped.text||'').slice(0,12000).trim(),parsed=splitImageRecipe(altered);
     // Only replace the draft when the crop produced more structured text.
     const score=p=>p.ingredients.length+p.steps.length;
     if(score(parsed)>score(parts)){data=cropped;text=altered;parts=parsed;}
    }
   }
   if(closed||!reading)return;
   if(text){rawText.textContent=text;raw.hidden=false;}
   if(!edited.has(ingredients))ingredients.value=parts.ingredients.join('\n');
   if(!edited.has(steps))steps.value=parts.steps.join('\n');
   // Never save OCR without a person comparing text and quantities to the image.
   if(!edited.has(ingredients)||!edited.has(steps))confirm.checked=false;
   if(editMode)status.textContent=parts.ingredients.length&&parts.steps.length&&data.confidence>=70
    ? 'Compare the draft with the Pin, especially the amounts. Nothing is saved until you confirm.'
    : 'Some text was unclear or could not be split. Copy only the missing text you can see. Leave it pending if a quantity or step is missing.';
  }catch{unreadable();}
  finally{reading=false;clearTimeout(timer);await stop();}
  }
 }
 const exported={open,splitImageRecipe};
 if(typeof module==='object'&&module.exports)module.exports=exported;
 else root.JamesPinRecipeReview=exported;
})(typeof window==='object'?window:globalThis);
