'use strict';
const {randomBytes}=require('node:crypto');
const {privateNoStore,requireAllowedHost,sessionFromRequest}=require('../auth.js');
const {enabled}=require('./crm-email-preview-gate.js');
const destination='/crm/email-test-live';

// Private, branch-only owner sign-in for the isolated Outlook preview.
// Existing James authentication endpoint, rate limiting and session cookie are unchanged.
function createPage(env=process.env){
 return (req,res)=>{
  privateNoStore(res);
  if(!enabled(env))return res.status(404).json({ok:false,error:'NOT_FOUND'});
  if(!requireAllowedHost(req,res))return;
  if(!['GET','HEAD'].includes(req.method)){
   res.setHeader('Allow','GET, HEAD');return res.status(405).end();
  }
  if(sessionFromRequest(req)){
   res.setHeader('Location',destination);return res.status(302).end();
  }
  const nonce=randomBytes(18).toString('base64');
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  // Preserve strict same-origin Origin checks for WebKit fetch POSTs; no external referrer.
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Content-Security-Policy',`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`);
  if(req.method==='HEAD')return res.status(200).end();
  return res.status(200).send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>James · Private preview sign-in</title><style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#09233c;color:#f8f4eb;font:17px system-ui,sans-serif;min-height:100dvh;display:grid;place-items:center}main{width:100%;max-width:460px;padding:20px}section{border:1px solid #c2a15d;border-radius:20px;padding:clamp(20px,5vw,32px);background:#0c2942}h1{font-family:Georgia,serif;color:#f6d891;font-weight:500;margin:0 0 12px}p{line-height:1.5}label{display:block;margin:18px 0 6px;font-weight:600}input{width:100%;background:#09233c;color:#f8f4eb;border:1px solid #c2a15d;border-radius:8px;padding:13px;font:16px system-ui;min-height:48px}button{width:100%;min-height:48px;margin-top:24px;padding:13px;border:1px solid #c2a15d;border-radius:8px;background:#f6d891;color:#09233c;font:600 16px system-ui;cursor:pointer}button:disabled{opacity:.5;cursor:default}#message{color:#f6d891;min-height:1.5em}</style><main><section><h1>James</h1><p>Sign in to the private Outlook test.</p><form id="login" method="post"><label for="email">Email</label><input id="email" type="email" name="email" autocomplete="username" required maxlength="254"><label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" required maxlength="512"><button id="submit" type="submit">Sign in</button></form><p id="message" role="status" aria-live="polite"></p></section></main><script nonce="${nonce}">(()=>{const form=document.getElementById('login'),email=document.getElementById('email'),password=document.getElementById('password'),button=document.getElementById('submit'),message=document.getElementById('message');let busy=false;form.addEventListener('submit',async event=>{event.preventDefault();if(busy)return;busy=true;button.disabled=true;message.textContent='Signing in…';try{const login=await fetch('/api/auth/login',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email.value,password:password.value})});password.value='';if(!login.ok||(await login.json()).ok!==true)throw Error('Sign-in unavailable');const session=await fetch('/api/auth/session',{method:'GET',credentials:'same-origin',cache:'no-store'});if(!session.ok||(await session.json()).ok!==true)throw Error('Session unavailable');location.replace('${destination}')}catch(_){message.textContent='Unable to sign in. Check your James credentials or try again later.'}finally{password.value='';busy=false;button.disabled=false}})})()</script></html>`);
 };
}
module.exports=createPage();
module.exports.createPage=createPage;
