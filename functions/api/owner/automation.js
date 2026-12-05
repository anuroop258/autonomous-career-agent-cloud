import {onRequestGet as readValidation, onRequestPost as executeValidation} from "../worker/provider-validation.js";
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
  const upstream=await readValidation({env});
  if(!upstream.ok) return reply({detail:"Provider validation ledger unavailable"},upstream.status);
  const ledger=await upstream.json();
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
    const result=await env.DB.prepare("SELECT t.task_id,t.portal,t.status,t.requested_at,t.updated_at,COALESCE(d.operation,'job_search') AS operation FROM tasks t LEFT JOIN task_details d ON d.task_id=t.task_id ORDER BY t.requested_at DESC LIMIT 20").all();
    if(result.success) {
      queueAvailable=true;
      tasks=(result.results||[]).map(t=>({task_id:t.task_id,portal:t.portal,status:t.status,requested_at:t.requested_at,updated_at:t.updated_at,operation:t.operation}));
    }
  } catch {}
  return reply({mode:"validation_only",applications_enabled:false,validation_enabled:env.PROVIDER_VALIDATION_ENABLED==="1",utc_day:new Date().toISOString().slice(0,10),
    providers:configured,runs,tasks,queue_available:queueAvailable,credits_measured:false,
    automatic_scheduling_enabled:false});
}
export async function onRequestPost({request,env}) {
  const denied=authorize(request,env); if(denied) return denied;
  let body; try{body=await request.clone().json();}catch{return reply({detail:"Invalid JSON"},400);}
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).some(k=>!["provider","confirm_validation"].includes(k)) || !providers.includes(body.provider) || body.confirm_validation!==true)
    return reply({detail:"Only explicit synthetic provider validation is allowed"},400);
  // Reuse existing atomic daily limits and fail-closed dispatch. Owner UI has no incident recovery bypass.
  return executeValidation({request,env});
}
