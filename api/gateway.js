const { privateNoStore, requireAllowedHost, requireAuth } = require("../lib/auth.js");
const app = require("../lib/routes/app.js");
const health = require("../lib/routes/health.js");
const loginPage = require("../lib/routes/login-page.js");
const login = require("../lib/routes/login.js");
const logout = require("../lib/routes/logout.js");
const session = require("../lib/routes/session.js");
const council = require("./council.js");
const fast = require("./fast.js");
const google = require("./google/[action].js");
const googleCallback = require("./google/callback.js");
const googleConnect = require("./google/connect.js");
const microsoftCallback = require("./microsoft/callback.js");
const microsoftConnect = require("./microsoft/connect.js");
const microsoftMail = require("./microsoft/mail.js");
const microsoftTriage = require("./microsoft/triage.js");
const tasks = require("./tasks.js");
const customerActivity = require("../lib/routes/customer-activity.js");
const attention = require("../lib/routes/attention.js");
const workbench = require('../lib/routes/workbench.js');
const conversation = require("../lib/routes/conversation.js");

const exactHandlers = new Map([
  ["api/health", health],
  ["api/lifestyle/feed", require("../lib/routes/lifestyle-feed.js")],
  ["api/lifestyle/cookbook", require("../lib/routes/recipe-book.js")],
  ["api/weather", require("../lib/routes/weather.js")],
  ["api/james/routing", require("../lib/routes/routing.js")],
  ["api/james/reminders", require("../lib/routes/reminders.js")],
  ["api/james/places", require("../lib/routes/places.js")],
  ["api/james/appointments", require("../lib/routes/appointments.js")],
  ["api/google/appointments/connect", require("../lib/appointments/connect.js").connect],
  ["api/james/workbench", workbench],
  ["api/james/conversation", conversation],
  ["api/james/voice", require("../lib/routes/voice.js")],
  ["api/james/speech", require("../lib/routes/speech.js")],
  ["api/james/files", require("../lib/routes/files.js")],
  ["api/auth/login", login],
  ["api/auth/logout", logout],
  ["api/auth/session", session],
  ["api/council", council],
  ["api/fast", fast],
  ["api/google/callback", googleCallback],
  ["api/google/gmail/connect", require("../lib/google/gmail-connect.js").connect],
  ["api/google/gmail/messages", require("../lib/google/gmail-mail.js")],
  ["api/google/capabilities", require("../lib/google/capabilities.js")],
  ["api/google/connect", googleConnect],
  ["api/microsoft/callback", microsoftCallback],
  ["api/microsoft/connect", microsoftConnect],
  ["api/microsoft/mail", microsoftMail],
  ["api/microsoft/compose", require("../lib/routes/outlook-compose.js")],
  ["api/microsoft/crm-email-test", require("../lib/routes/crm-email-test.js")],
  ["api/microsoft/triage", microsoftTriage],
  ["api/travel/forecast", require("../lib/routes/trip-forecast.js")],
  ["api/tasks", tasks],
  ["api/attention", attention],
  ["api/attention/alert", require("../lib/routes/review-alert.js")],
  ["api/attention/decision", require("../lib/routes/attention-decision.js")],
  ["api/attention/background-scan", require("../lib/routes/attention-background.js")],
  ["api/attention/scan", require("../lib/routes/attention-scan.js")],
  ["api/customer-activity", customerActivity],
  ["api/customer-database", require("../lib/routes/customer-database.js")]
]);

function requestedPath(req) {
  const value = req.query?.path;
  if (Array.isArray(value) || typeof value !== "string") return null;
  return value.replace(/^\/+/, "");
}

module.exports = async function handler(req, res) {
  // Constant, non-sensitive marker used to distinguish this application
  // boundary from Vercel Authentication or another upstream response.
  res.setHeader("X-Application-Gateway", "enforced");
  privateNoStore(res);
  if (!requireAllowedHost(req, res)) return;

  const route = requestedPath(req);
  if (route === null || route.includes("\0") || route.length > 2048) {
    return res.status(400).json({ ok: false, error: "INVALID_REQUEST" });
  }

  // Dedicated branch has no ordinary mail, CRM, calendar, voice, or other live API surface.
  // Leave the working and production builds unchanged. No change to owner authentication.
  const controlledGate=require("../lib/routes/crm-email-preview-gate.js");
  if(controlledGate.misconfigured())return res.status(404).json({ok:false,error:"NOT_FOUND"});
  if(process.env.VERCEL_GIT_COMMIT_REF===controlledGate.branch){
    const hosted=require("../lib/intelligent-crm/hosted-workflow.cjs");
    if(!hosted.allowedHost(req))return res.status(404).json({ok:false,error:"NOT_FOUND"});
    const workflow=require("../lib/routes/crm-hosted-workflow.js");
    if(workflow.paths(route))return workflow.handler(req,res,route);
    if(route==="login"||route==="login.html")return require("../lib/routes/crm-email-preview-login.js")(req,res);
    if(!["api/auth/login","api/auth/logout","api/auth/session"].includes(route))return res.status(404).json({ok:false,error:"NOT_FOUND"});
  }
  if(route==="crm/email-test-live")return require("../lib/routes/crm-email-live-page.js")(req,res);

  if(route==='review/alerts/worker.js'){
    if(!requireAuth(req,res))return;
    if(!['GET','HEAD'].includes(req.method)){
      res.setHeader('Allow','GET, HEAD');
      return res.status(405).end();
    }
    res.setHeader('Content-Type','text/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed','/review/alerts/');
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'");
    return req.method==='HEAD'?res.status(200).end():res.status(200).send(require('node:fs').readFileSync('saved-review-worker.js','utf8'));
  }
  const review = /^review\/mail\/([a-f0-9]{64})$/.exec(route);
  if (review) return attention.savedReview(req, res, review[1]);

  // Protected Vercel Preview only: self-contained fictional interface.
  // Never exposed by production and never reads a real auth/session/provider.
  if(route === "customer-demo" || route === "customer-demo.html"){
    const permitted = process.env.VERCEL_ENV === "preview" &&
      process.env.VERCEL_GIT_COMMIT_REF === "feature/customer-activity-overlay-prototype-20261020" &&
      (req.method === "GET" || req.method === "HEAD");
    if(!permitted) return res.status(404).json({ok:false,error:"NOT_FOUND"});
    const fs=require("node:fs"),path=require("node:path");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Robots-Tag","noindex, nofollow, noarchive");
    res.setHeader("X-James-Demo-Only","synthetic");
    if(req.method === "HEAD")return res.status(200).end();
    return res.status(200).send(fs.readFileSync(path.join(process.cwd(),"customer-demo.html"),"utf8"));
  }
  // A branch-scoped preview cannot use the production-only James login.
  // Redirect its landing page to fictional review, never affecting production.
  if ((route === "" || route === "index.html" || route === "login" || route === "login.html") &&
      process.env.VERCEL_ENV === "preview" &&
      process.env.VERCEL_GIT_COMMIT_REF === "feature/customer-activity-overlay-prototype-20261020" &&
      (req.method === "GET" || req.method === "HEAD")) {
    res.setHeader("Location", "/customer-demo");
    return res.status(302).end();
  }
  if (route === 'entrance-scenes.js' || loginPage.matchLoginPoster(route) || route === 'login-art-dark.png' || route === 'login-art-light.png' || loginPage.matchLoginScene(route)) return loginPage.artwork(req,res,route);
  if (route === "login" || route === "login.html") return loginPage(req, res);
  if (route === "" || route === "index.html") return app(req, res);
  if (route === "calendar-test.html" || route === "council-test.html") {
    req.jamesResource = { document: route };
    return app(req, res);
  }
  if (
    route.startsWith("workbench/") ||
    route === "app.js" ||
    route === "appointments-ui.js" || route === "location-context.js" || route === "reminders-ui.js" || route === "wake-listener.js" || route === "wall-display.js" ||
    route === "customer-activity-ui.js" || route === "customer-database.css" || route === "customer-database-ui.js" ||
    ["realtime-coordinator.mjs","turn-timing.mjs","voice-session.js","conversation-ui.js","conversation-runtime.js","conversation-identity.mjs","conversation-bridge.mjs"].includes(route) ||
    route === "mail-refresh.js" || route === "mail-attention.js" || ["magazine.js","recipe-guide.js","recipe-discovery.css"].includes(route) || route === "travel.js" ||
    route === "calendar-sync.js" ||
    route === "styles.css" ||
    route === "welcome.css" ||
    route === "welcome.js" ||
    route === "james-orb-v1.png" ||
    route.startsWith("assets/")
  ) {
    req.jamesResource = { asset: route };
    return app(req, res);
  }

  const ocrAsset = /^api\/lifestyle\/cookbook-ocr\/([a-z.]+)$/.exec(route);
  if (ocrAsset) return require("../lib/routes/cookbook-ocr.js")(req,res,ocrAsset[1]);

  const exactHandler = exactHandlers.get(route);
  if (exactHandler) return exactHandler(req, res);

  const googleMatch = /^api\/google\/(status|calendars|events)$/.exec(route);
  if (googleMatch) {
    req.query.action = googleMatch[1];
    return google(req, res);
  }

  const authenticated = requireAuth(req, res);
  if (!authenticated) return;
  return res.status(404).json({ ok: false, error: "NOT_FOUND" });
};

module.exports.requestedPath = requestedPath;


