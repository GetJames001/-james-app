'use strict';
const branch='qa/crm-outlook-controlled-self-test-20261217';
const isolated=(env=process.env)=>env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===branch;
const misconfigured=(env=process.env)=>env.VERCEL_ENV==='preview'&&env.JAMES_CRM_CONTROLLED_EMAIL_TEST==='enabled'&&!isolated(env);
const enabled=(env=process.env)=>isolated(env)&&env.JAMES_CRM_CONTROLLED_EMAIL_TEST==='enabled'&&env.JAMES_CRM_OFFLINE_FIXTURE!=='1';
const paths=new Set(['login','login.html','api/auth/login','api/auth/logout','api/auth/session','crm/email-test-live','api/microsoft/crm-email-test','entrance-scenes.js','login-art-dark.png','login-art-light.png']);
const allowed=(route,loginPage)=>paths.has(route)||loginPage.matchLoginPoster(route)||loginPage.matchLoginScene(route);
module.exports={branch,isolated,enabled,allowed,misconfigured};
