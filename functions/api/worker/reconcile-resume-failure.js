// One reviewed incident, not a general override of uncertain application outcomes.
// Encrypted evidence audit 47643126247 proves required tailoring aborted before
// form filling: fontawesome5.sty missing, no resume and no result marker.
// Preserve original task, history and rolling dispatch count. Never retry it.
const TASK='7a1099d7-32b8-4ff8-bd8e-a5aadce01ed0',DISPATCH='e8518892-42fb-4501-b099-ae72775c2a7a',RUN='47642122803';
const REVISION='resume-prefill-20261206-v1';
const ORIGIN='https://autonomous-career-agent-cloud.pages.dev';
const RAILWAY='https://autonomous-career-agent-private-data-production.up.railway.app';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
const noIntent="NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id='"+TASK+"' OR state IN ('RESERVED','UNCERTAIN'))";
const idle="NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' OR (state='UNKNOWN_OUTCOME' AND task_id<>'"+TASK+"')) AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping')) AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))";
const target="task_id='"+TASK+"' AND origin='continuous' AND state='UNKNOWN_OUTCOME' AND outcome='UNKNOWN' AND attempt=1 AND launch_started=1 AND lease IS NOT NULL AND lease_until<=?";
const dispatch="dispatch_id='"+DISPATCH+"' AND workflow_run_id='"+RUN+"' AND scope='continuous' AND state='blocked' AND result='review_required'";
const repaired="EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id='"+TASK+"' AND state='BLOCKED' AND outcome IN ('RESUME_TAILORING_REQUIRED','SUBMISSION_UNCERTAIN') AND stop_requested=1) AND EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE dispatch_id='"+DISPATCH+"' AND state='finished' AND result='verified_prefill_failure_no_retry')";
const quarantined="task_id='"+TASK+"' AND origin='continuous' AND state='BLOCKED' AND outcome='SUBMISSION_UNCERTAIN' AND stop_requested=1 AND attempt=1 AND launch_started=1 AND lease IS NOT NULL AND lease_until<=?";
const condition="EXISTS(SELECT 1 FROM event_application_tasks WHERE ("+target+") OR ("+quarantined+")) AND EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE "+dispatch+") AND "+noIntent+" AND "+idle;
export async function repair(db,t){
 const guard=db.prepare("SELECT CASE WHEN "+condition+" THEN 1 ELSE json('invalid') END AS allowed").bind(t,t);
 const a=db.prepare("UPDATE event_application_tasks SET state='BLOCKED',outcome='RESUME_TAILORING_REQUIRED',stop_requested=1,updated_at=? WHERE "+target).bind(t,t);
 const b=db.prepare("UPDATE event_continuous_dispatch SET state='finished',result='verified_prefill_failure_no_retry',updated_at=? WHERE "+dispatch).bind(t);
 const results=await db.batch([guard,a,b]);
 if(results.length!==3||results.some(r=>!r.success)||![0,1].includes(results[1].meta?.changes)||results[2].meta?.changes!==1)throw Error('repair unconfirmed');
}
export async function onRequest({request,env}){
 if(new URL(request.url).origin!==ORIGIN)return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 if(!env.DB)return reply({detail:'Ledger unavailable'},503);
 try{
  const db=env.DB,t=Math.floor(Date.now()/1000);
  const done=await db.prepare("SELECT CASE WHEN "+repaired+" THEN 1 ELSE 0 END AS n").first();
  if(done?.n===1)return reply({revision:REVISION,repaired:true});
  const gate=await db.prepare("SELECT CASE WHEN "+condition+" THEN 1 ELSE 0 END AS n").bind(t,t).first();
  if(request.method==='GET')return reply({revision:REVISION,repaired:false,ledger_ready:gate?.n===1});
  if(request.method!=='POST')return reply({detail:'Method not allowed'},405);
  const raw=await request.text();if(raw.length>150)return reply({detail:'Invalid confirmation'},400);
  const b=JSON.parse(raw);if(b?.revision!==REVISION||b?.confirm!=='VERIFIED_PRE_FILL_ABORT'||Object.keys(b).length!==2)return reply({detail:'Invalid confirmation'},400);
  if(gate?.n!==1)return reply({detail:'Exact reviewed ledger state unavailable; no writes'},409);
  // Do not unblock the queue until the actual repaired runtime has passed its
  // build-time font compilation probe. No provider execution is initiated here.
  const h=await fetch(RAILWAY+'/health',{redirect:'manual',signal:AbortSignal.timeout(15000)});
  if(!h.ok||(await h.json()).resume_compiler_ready!==true)return reply({detail:'Updated resume compiler not deployed; no writes'},409);
  if(!env.GH_DISPATCH_TOKEN)return reply({detail:'Workflow verification unavailable'},503);
  const g=await fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+RUN,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-Reviewed-Recovery'}});
  const run=g.ok?await g.json():null;
  if(String(run?.id)!==RUN||run?.status!=='completed'||run?.conclusion!=='failure')return reply({detail:'Original worker termination unverified; no writes'},409);
  await repair(db,Math.floor(Date.now()/1000));
  const verified=await db.prepare("SELECT CASE WHEN "+repaired+" THEN 1 ELSE 0 END AS n").first();
  return reply({revision:REVISION,repaired:verified?.n===1},verified?.n===1?200:503);
 }catch{return reply({detail:'Exact repair unavailable or ambiguous; inspect before retry'},503)}
}
