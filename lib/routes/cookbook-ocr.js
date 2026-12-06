'use strict';
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {requireAuth,privateNoStore}=require('../auth');
const assets=new Map([
 ['review.js',['cookbook-pin-review.js','text/javascript; charset=utf-8']],
 ['app.js',['node_modules/tesseract.js/dist/tesseract.min.js','text/javascript; charset=utf-8']],
 ['worker.js',['node_modules/tesseract.js/dist/worker.min.js','text/javascript; charset=utf-8']],
 ['core.js',['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','text/javascript; charset=utf-8']],
 ['eng.traineddata.gz',['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','application/octet-stream']]
]);
module.exports=function cookbookOcr(req,res,name){
 privateNoStore(res);
 if(!requireAuth(req,res))return;
 const selected=assets.get(name);
 if(!selected)return res.status(404).end();
 if(req.method!=='GET'&&req.method!=='HEAD')return res.status(405).end();
 try{
  const data=readFileSync(path.join(process.cwd(),selected[0]));
  res.setHeader('Content-Type',selected[1]);
  res.setHeader('Content-Length',data.length);
  return req.method==='HEAD'?res.status(200).end():res.status(200).send(data);
 }catch{return res.status(503).end();}
};
