'use strict';
const {captureEnabled,qaConfiguration,createPinnedReader}=require('./qa-replay-reader.cjs');
const {createStore}=require('./mail-trip-store.cjs');
const {createQueue}=require('./pending-queue.cjs');
function createReplay({env=process.env,readGmail,command,queueFactory=createQueue,storeFactory=createStore}){
 const config=qaConfiguration(env);
 const capture=captureEnabled(env);
 if(!config&&!capture)return null;
 const read=!capture&&createPinnedReader({...config,readGmail});
 const queue=queueFactory({command,environment:'preview',maxEntries:capture?1000:100});
 const store=storeFactory({command,environment:'preview'});
 const stage='fetch';
 const scope=req=>req?.headers?.host===env.JAMES_TRAVEL_QA_BRANCH_URL;
 return {
  async prepare(owner,req,messages=[]){
   if(!scope(req))return;
   if(capture){
    const jobs=messages.filter(m=>!m.sourceFolder&&/^gmail:[a-zA-Z0-9_-]+$/.test(m.id)).map(m=>({provider:'gmail',messageId:m.id.slice(6)}));
    if(jobs.length)await queue.enqueue(owner,stage,jobs);
    return;
   }
   await queue.enqueue(owner,stage,[{provider:'gmail',messageId:config.messageId}]);
  },
  async sync(owner,_snapshot,req){
   if(!scope(req))return {status:'not_enabled'};
   const result=await queue.drain(owner,stage,async job=>{
    if(!capture){await store.upsert(owner,await read(job));return;}
    const result=await readGmail({messageId:job.messageId,travel:true});
    if(!result.connected||result.message?.id!=='gmail:'+job.messageId)throw Error('TRAVEL_MAIL_UNAVAILABLE');
    for(const candidate of require('./inbox-itinerary.cjs').fromInbox(result.message))await store.upsert(owner,candidate);
   },{limit:capture?8:1});
   const outstanding=await queue.status(owner,stage);
   return {status:outstanding.blocked?'blocked':(outstanding.pending||outstanding.running)?'pending':'checked',completed:result.completed};
  }
 };
}
module.exports={createReplay};
