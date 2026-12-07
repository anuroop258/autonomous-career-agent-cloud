import {onRequestGet as readValidation, onRequestPost as executeValidation} from "../worker/provider-validation.js";
import {portalReadiness} from "./portal.js";
import {onRequestGet as getTaskStatus} from "../automation/status.js";
import {findWorkflowRun} from "../../_lib/github.js";

const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const providers=["github","apify","railway"];
function authorize(request,env) {
  const expected=env.AUTOMATION_PASSWORD;
  if (typeof expected!=="string" || !expected) return reply({detail:"Owner access is not configured"},503);
  const actual=request.headers.get("X-Automation-Password")||"";
  let diff=actual.length^expected.length;
  for(let i=0;i<expected.length;i++) diff|=(actual.charCodeAt(i)||0)^expected.charCodeAt(i);
  if(diff!==0) return reply({detail:"Incorrect automation password"},401);
  return null;
}
export async function onRequestGet({request,env}) {
  const denied=authorize(request,env); if(denied) return denied;
  // Diagnostics are secondary; their availability must never block the operational UI.
  let ledger={runs:[],diagnostics:null},validationAvailable=false;
  try {
    const upstream=await readValidation({env});
    if(upstream.ok){ledger=await upstream.json();validationAvailable=true;}
  } catch {}
  const configured={
    github:Boolean(env.GH_REPO_OWNER==="anuroop258" && env.GH_REPO_NAME==="autonomous-career-agent-cloud" && env.GH_DISPATCH_TOKEN),
    apify:Boolean(/^[A-Za-z0-9]{17}$/.test(env.APIFY_VALIDATION_ACTOR_ID||"") && env.APIFY_VALIDATION_TOKEN),
    railway:ledger.diagnostics?.railway_configured===true
  };
  // Do not pass arbitrary ledger columns, callback errors, logs, private data or binding values to browsers.
  const runs=(ledger.runs||[]).slice(0,30).filter(r=>providers.includes(r.provider)).map(r=>({
    provider:r.provider,request_id:r.request_id,day_utc:r.day_utc,status:r.status,http_status:r.http_status,created_at:r.created_at,updated_at:r.updated_at
  }));
  // "accepted" is not proof of successful execution. Resolve the most recent GitHub dispatch read-only.
  const gh=runs.find(r=>r.provider==="github" && r.status==="accepted");
  if(gh) {
    try {
      const run=await findWorkflowRun(env,gh.request_id);
      if(run) {
        gh.workflow_status=run.status;
        gh.workflow_conclusion=run.conclusion;
        gh.workflow_run_id=/^\d+$/.test(run.id)?run.id:null;
      }
    } catch {gh.workflow_status="unavailable";}
  }
  let tasks=[],queueAvailable=false;
  try {
    const response=await getTaskStatus({env});
    if(response.ok){
      const result=await response.json();
      queueAvailable=true;
      tasks=(result.tasks||[]).slice(0,20).map(t=>({task_id:t.task_id,portal:t.portal,status:t.status,requested_at:t.requested_at,updated_at:t.updated_at,operation:t.operation,job_ref:t.job_ref,...(t.job_ref==='railway-native-naukri'?{error:t.error,log_tail:t.log_tail}: {})}));
    }
  } catch {}
  // Metadata only. Never return portal cookies, session ciphertext or revision tokens.
  let portalSessions=null;
  if(env.DB) {
    try {
      const result=await env.DB.prepare("SELECT portal,updated_at FROM private_portal_sessions").all();
      if(result.success&&Array.isArray(result.results)) {
        portalSessions={};
        for(const row of result.results) if(["naukri","linkedin","indeed","shine","timesjobs","glassdoor"].includes(row.portal)&&Number.isSafeInteger(row.updated_at)&&row.updated_at>0) portalSessions[row.portal]={saved_at:row.updated_at};
      }
    } catch {} // A missing session table must not hide the browser launch controls.
  }
  const browserConfigured=Boolean(env.DB&&env.EVENT_PREVIEW_ENABLED==="1"&&String(env.RAILWAY_RUNNER_API_KEY||"").length>=32&&String(env.RAILWAY_RUNNER_URL||"").replace(/\/$/,"")==="https://autonomous-career-agent-private-data-production.up.railway.app");
  const browserBlocked=env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==="1";
  const nativeModeBlocked=env.EVENT_PREVIEW_ENABLED==="1";
  return reply({mode:"validation_only",applications_enabled:false,validation_enabled:env.PROVIDER_VALIDATION_ENABLED==="1",utc_day:new Date().toISOString().slice(0,10),
    providers:configured,runs,tasks,queue_available:queueAvailable,credits_measured:false,validation_available:validationAvailable,
    automatic_scheduling_enabled:false,native_portals:portalReadiness(env),portal_sessions:portalSessions,portal_browser_configured:browserConfigured,portal_browser_mode_blocked:browserBlocked,native_mode_blocked:nativeModeBlocked});
}
export async function onRequestPost({request,env}) {
  const denied=authorize(request,env); if(denied) return denied;
  let body; try{body=await request.clone().json();}catch{return reply({detail:"Invalid JSON"},400);}
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).some(k=>!["provider","confirm_validation"].includes(k)) || !providers.includes(body.provider) || body.confirm_validation!==true)
    return reply({detail:"Only explicit synthetic provider validation is allowed"},400);
  // Reuse existing atomic daily limits and fail-closed dispatch. Owner UI has no incident recovery bypass.
  return executeValidation({request,env});
}
