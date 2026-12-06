// Reviewed incident only: encrypted audit run 47662618775 proves zero
// filled fields, no resume upload, and required tailoring abort before submit.
// Original workflow 47661196603 completed failure. Preserve conflict archive,
// original attempt, submission ledger, and daily dispatch usage. No wake/retry.
const TASK='ad257030-0c4a-4089-ab05-b8484cc79477',DISPATCH='3099d455-e2ee-4364-af16-de2e6a02f0f6',RUN='47661196603';
const REVISION='verified-lmodern-prefill-20261206-v1';
const ORIGIN='https://autonomous-career-agent-cloud.pages.dev',RAILWAY='https://autonomous-career-agent-private-data-production.up.railway.app';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0};
const target="task_id='"+TASK+"' AND state='BLOCKED' AND outcome='RESUME_TAILORING_REQUIRED' AND attempt=1 AND launch_started=1 AND lease IS NOT NULL AND lease_until<=?";
const dispatch="dispatch_id='"+DISPATCH+"' AND workflow_run_id='"+RUN+"' AND state='blocked' AND result='review_required' AND ((scope='manual' AND task_id='"+TASK+"') OR (scope='continuous' AND task_id IS NULL))";
const guard="EXISTS(SELECT 1 FROM event_application_tasks WHERE "+target+") AND EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE "+dispatch+") AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id='"+TASK+"' OR state IN ('RESERVED','UNCERTAIN')) AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state IN ('CLAIMED','UNKNOWN_OUTCOME','QUEUED')) AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping')) AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing')) AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE dispatch_id<>'"+DISPATCH+"' AND state IN ('dispatching','accepted','running','invoking','blocked')) AND NOT EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)";
const done="EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id='"+TASK+"' AND state='BLOCKED' AND outcome='RESUME_TAILORING_REQUIRED' AND stop_requested=1) AND EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE dispatch_id='"+DISPATCH+"' AND workflow_run_id='"+RUN+"' AND state='finished' AND result='verified_prefill_failure_no_retry')";
export async function repair(db,t){
 const qs=[db.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE json('invalid') END").bind(t),
 db.prepare("UPDATE event_application_tasks SET stop_requested=1,updated_at=? WHERE "+target).bind(t,t),
 db.prepare("UPDATE event_continuous_dispatch SET state='finished',result='verified_prefill_failure_no_retry',updated_at=? WHERE "+dispatch).bind(t)];
 const r=await db.batch(qs);
 if(r.length!==3||r.some(x=>!x.success)||r[1].meta?.changes!==1||r[2].meta?.changes!==1)throw Error('unconfirmed');
}
export async function onRequest({request,env}){
 if(new URL(request.url).origin!==ORIGIN)return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 if(!env.DB)return reply({detail:'Ledger unavailable'},503);
 try{
  const db=env.DB,t=Math.floor(Date.now()/1000);
  if((await db.prepare("SELECT CASE WHEN "+done+" THEN 1 ELSE 0 END AS n").first())?.n===1)return reply({revision:REVISION,repaired:true});
  const ready=(await db.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE 0 END AS n").bind(t).first())?.n===1;
  if(request.method==='GET')return reply({revision:REVISION,repaired:false,ledger_ready:ready});
  if(request.method!=='POST')return reply({detail:'Method not allowed'},405);
  const raw=await request.text();if(raw.length>200)return reply({detail:'Invalid confirmation'},400);
  const b=JSON.parse(raw);if(b?.revision!==REVISION||b?.confirm!=='VERIFIED_PRE_FILL_ABORT'||Object.keys(b).length!==2)return reply({detail:'Invalid confirmation'},400);
  if(!ready)return reply({detail:'Exact reviewed ledger state unavailable; no writes'},409);
  const health=await fetch(RAILWAY+'/health',{redirect:'manual',signal:AbortSignal.timeout(15000)});
  if(!health.ok||(await health.json()).resume_compiler_ready!==true)return reply({detail:'Updated resume compiler not deployed; no writes'},409);
  if(!env.GH_DISPATCH_TOKEN)return reply({detail:'Workflow verification unavailable'},503);
  const g=await fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+RUN,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-reviewed-recovery'}});
  const run=g.ok?await g.json():null;
  if(String(run?.id)!==RUN||run?.status!=='completed'||run?.conclusion!=='failure'||run?.display_title!=='Continuous fill '+DISPATCH)return reply({detail:'Original worker termination unverified; no writes'},409);
  await repair(db,Math.floor(Date.now()/1000));
  const verified=(await db.prepare("SELECT CASE WHEN "+done+" THEN 1 ELSE 0 END AS n").first())?.n===1;
  return reply({revision:REVISION,repaired:verified},verified?200:503);
 }catch{return reply({detail:'Exact repair unavailable or ambiguous; inspect before retry'},503)}
}
