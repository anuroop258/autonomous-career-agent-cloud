import {engineDiagnostic,verificationDiagnostic,failureDiagnostic} from '../../_lib/engine_diagnostic.js';
import {matchesManualTarget,targetSchema} from '../../_lib/manual_job_identity.js';
// Existing integration-key protection comes from _middleware. This is fill-only.
import {handle,normalize} from '../../_lib/event_delivery_preview.js';
import {samePosting} from '../../_lib/owner_url_batch.js';
import {dispatchDiagnostics} from '../../_lib/continuous_dispatch.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function runtime(env){
 if(env.EVENT_PREVIEW_ENABLED!=='1'||!env.DB||String(env.EVENT_OWNER_KEY||'').length<32||String(env.EVENT_WORKER_KEY||'').length<32||env.EVENT_OWNER_KEY===env.EVENT_WORKER_KEY)throw Error('Independent event credentials are not ready');
 const url=new URL(env.RAILWAY_RUNNER_URL||'');
 if(url.protocol!=='https:'||!/^[-a-z0-9]+\.up\.railway\.app$/.test(url.hostname)||url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash||String(env.RAILWAY_RUNNER_API_KEY||'').length<32)throw Error('Railway runtime configuration is not ready');
 return url.origin;
}
function apifyConfig(env){
 const actor=env.APIFY_VALIDATION_ACTOR_ID;
 if(actor!=='uFv1CFicBraDkLqIs'||!env.APIFY_VALIDATION_TOKEN||env.APIFY_RUNNER_BUILD!=='0.0.3')throw Error('Private Actor credentials or pinned build not ready');
 return {actor,key:env.APIFY_VALIDATION_TOKEN,build:env.APIFY_RUNNER_BUILD};
}
const runIdValid=id=>typeof id==='string'&&/^[A-Za-z0-9]{17}$/.test(id);
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const apifyHeaders=key=>({Authorization:'Bearer '+key,'Content-Type':'application/json','User-Agent':'CareerAgent-Bounded-Control/1.0'});
async function apifyBudget(key){
 if(!key)return {available:false,reason:'token_missing'};
 try{
  const r=await fetch('https://api.apify.com/v2/users/me/limits',{headers:apifyHeaders(key),redirect:'manual',signal:AbortSignal.timeout(15000)});
  if(!r.ok)return {available:false,http_status:r.status};
  const d=(await r.json()).data;
  const used=money(d?.current?.monthlyUsageUsd),limit=money(d?.limits?.maxMonthlyUsageUsd);
  const active=d?.current?.activeActorJobCount;
  if(used===null||limit===null||!Number.isInteger(active)||active<0)return {available:false,reason:'usage_not_verified'};
  const ceiling=Math.min(5,limit);
  return {available:true,used_usd:used,account_limit_usd:limit,free_budget_ceiling_usd:ceiling,remaining_usd:Math.max(0,ceiling-used),active_jobs:active,can_reserve_one_run:used+0.10<=ceiling&&active===0};
 }catch{return {available:false,reason:'usage_unavailable'};}
}
async function auditRuntime(env){
 const rows=await env.DB.prepare("SELECT task_id,state,outcome,attempt,launch_started,lease_until,updated_at,json_extract(payload,'$.job_key') AS job_key,json_extract(payload,'$.title') AS title,json_extract(payload,'$.company') AS company,json_extract(payload,'$.source') AS source,json_extract(payload,'$.job_url') AS job_url,json_extract(payload,'$.target_url') AS target_url,json_extract(payload,'$.profile_platform') AS profile_platform,json_extract(payload,'$.freshness_basis') AS freshness_basis,json_extract(payload,'$.first_seen_at') AS first_seen_at FROM event_application_tasks ORDER BY updated_at DESC LIMIT 30").all();
 const grouped=await env.DB.prepare("SELECT state,COUNT(*) AS n FROM event_application_tasks GROUP BY state").all();
 const history=await env.DB.prepare("SELECT task_id,attempt,state,outcome,recorded_at FROM event_attempt_history ORDER BY id DESC LIMIT 50").all();
 if(!rows.success||!grouped.success||!history.success)return reply({detail:'Event ledger unavailable'},503);
 const budget=await apifyBudget(env.APIFY_VALIDATION_TOKEN);
 const token=env.APIFY_VALIDATION_TOKEN;
 let latest=null;
 if(token&&env.APIFY_VALIDATION_ACTOR_ID==='uFv1CFicBraDkLqIs'){
  try{
   const r=await fetch('https://api.apify.com/v2/actors/uFv1CFicBraDkLqIs/runs/last',{headers:apifyHeaders(token),redirect:'manual',signal:AbortSignal.timeout(15000)});
   if(r.ok){
    const d=(await r.json()).data;
    latest={id:runIdValid(d?.id)?d.id:null,status:d?.status,build:d?.buildNumber,started_at:d?.startedAt,finished_at:d?.finishedAt,usage_total_usd:money(d?.usageTotalUsd)};
   }else latest={http_status:r.status};
  }catch{latest={reason:'read_unavailable'};}
 }
 return reply({mode:'read_only_reconciliation',applications_enabled:false,counts:grouped.results,tasks:rows.results,attempt_history:history.results,apify_budget:budget,apify_latest_run:latest,apify_build_configured:env.APIFY_RUNNER_BUILD==='0.0.3'});
}
export async function runApify(env,packet){
 const c=apifyConfig(env),headers=apifyHeaders(c.key);
 const q=new URLSearchParams({build:c.build,timeout:'180',memory:'1024',maxTotalChargeUsd:'0.10',restartOnError:'false',forcePermissionLevel:'LIMITED_PERMISSIONS',waitForFinish:'60'});
 const response=await fetch('https://api.apify.com/v2/actors/'+c.actor+'/runs?'+q,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(75000),headers,body:JSON.stringify({packet})});
 if(!response.ok)return response;
 let run=(await response.json()).data;
 if(!runIdValid(run?.id))return reply({status:'UNKNOWN_OUTCOME'},502);
 const id=run.id, terminal=new Set(['SUCCEEDED','FAILED','ABORTED','TIMED-OUT']);
 const evidence=()=>({provider_run_id:id,provider_run_status:run.status,provider_usage_total_usd:money(run.usageTotalUsd)});
 // Never repeat the POST. Poll only the original run, in documented <=60s windows.
 for(let n=0;n<3&&!terminal.has(run.status);n++){
  try{
   const poll=await fetch('https://api.apify.com/v2/actor-runs/'+id+'?waitForFinish=40',{headers,redirect:'manual',signal:AbortSignal.timeout(50000)});
   if(!poll.ok)return reply({status:'UNKNOWN_OUTCOME',...evidence()},502);
   const next=(await poll.json()).data;
   if(next?.id!==id)return reply({status:'UNKNOWN_OUTCOME',...evidence()},502);
   run=next;
  }catch{return reply({status:'UNKNOWN_OUTCOME',...evidence()},502);}
 }
 if(run.status!=='SUCCEEDED'||!runIdValid(run.defaultDatasetId)||!runIdValid(run.defaultKeyValueStoreId))return reply({status:'UNKNOWN_OUTCOME',...evidence()},502);
 const summary=await fetch('https://api.apify.com/v2/datasets/'+run.defaultDatasetId+'/items?format=json&clean=true&limit=2',{headers,redirect:'manual',signal:AbortSignal.timeout(15000)});
 if(!summary.ok)return reply({status:'UNKNOWN_OUTCOME'},502);
 const rows=await summary.json();if(!Array.isArray(rows)||rows.length!==1)return reply({status:'UNKNOWN_OUTCOME'},502);
 const state=await fetch('https://api.apify.com/v2/key-value-stores/'+run.defaultKeyValueStoreId+'/records/ENCRYPTED_PRIVATE_STATE',{headers,redirect:'manual',signal:AbortSignal.timeout(15000)});
 let ciphertext=null;if(state.ok){ciphertext=await state.text();if(ciphertext.length>8000000)throw Error('state limit');}else if(state.status!==404)throw Error('private state unavailable');
 return reply({...rows[0],...evidence(),private_bundle:ciphertext});
}
async function providerResult(env,result,submissionEnabled){
  // Preserve encrypted evidence even for an uncertain engine result; never auto-retry it.
  const receipt=submissionEnabled&&result.applications_submitted===1&&result.outcome==='SUBMITTED'&&result.status==='SUBMITTED'&&typeof result.task_id==='string'&&result.private_bundle?await env.DB.prepare("SELECT state FROM event_submission_intents WHERE task_id=? AND state='CONFIRMED'").bind(result.task_id).first():null;
  const submitted=receipt?.state==='CONFIRMED';
  const uncertain=result.applications_submitted!==0&&!submitted;
  return reply({status:uncertain?'UNKNOWN_OUTCOME':result.status,applications_submitted:result.applications_submitted??null,capture_warnings:result.capture_warnings||[],...engineDiagnostic(result),...failureDiagnostic(result),engine_error_types:result.engine_error_types||[],outcome:result.outcome||null,task_id:result.task_id||null,submission_confirmed:submitted,applications_enabled:submissionEnabled,verification_diagnostic:verificationDiagnostic(result.verification_diagnostic),provider_run_id:runIdValid(result.provider_run_id)?result.provider_run_id:null,provider_run_status:result.provider_run_status||null,provider_usage_total_usd:money(result.provider_usage_total_usd),elapsed_seconds:result.elapsed_seconds||null,sampled_process_tree_rss_mb:result.sampled_process_tree_rss_mb||null,private_bundle:result.private_bundle||null});
}
async function recordDispatchFailure(env,dispatch,run,result){
 const diagnostic=failureDiagnostic(result);
 if(!diagnostic||['SUBMITTED','ALREADY_APPLIED'].includes(result?.outcome))return;
 const task=typeof result?.task_id==='string'&&/^[a-f0-9-]{36}$/.test(result.task_id)?result.task_id:null;
 try{
  await env.DB.prepare("UPDATE event_continuous_dispatch SET result=? WHERE dispatch_id=? AND workflow_run_id=? AND state='invoking' AND (? IS NULL OR task_id=?)").bind(JSON.stringify({ack:'provider_failure_observed',failure_diagnostic:diagnostic}),dispatch,run,task,task).run();
 }catch{} // Diagnostics must not change the authoritative submission outcome.
}
async function pollDispatch(env,query){
 const dispatch=query.searchParams.get('dispatch_id'),run=query.searchParams.get('workflow_run_id');
 if(!/^[a-f0-9-]{36}$/.test(dispatch||'')||!/^\d{1,24}$/.test(run||''))return reply({detail:'Invalid dispatch scope'},400);
 const row=await env.DB.prepare("SELECT dispatch_id FROM event_continuous_dispatch WHERE dispatch_id=? AND workflow_run_id=? AND state='invoking'").bind(dispatch,run).first();
 if(!row)return reply({detail:'Scoped dispatch unavailable'},409);
 const r=await fetch(runtime(env)+'/execute-result/'+dispatch,{redirect:'manual',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY}});
 if(r.status===202)return reply({status:'RUNNING'},202);
 if(!r.ok){
  let diagnostic=null;try{diagnostic=failureDiagnostic(await r.json());}catch{}
  if(diagnostic)await recordDispatchFailure(env,dispatch,run,diagnostic);
  return reply({status:'UNKNOWN_OUTCOME',detail:'Provider acknowledgement unavailable; inspect the original attempt',upstream_status:r.status,...diagnostic},502);
 }
 const result=await r.json();
 if(typeof result.dispatch_submission_enabled!=='boolean')return reply({status:'UNKNOWN_OUTCOME',detail:'Provider acknowledgement unavailable; do not retry automatically'},502);
 await recordDispatchFailure(env,dispatch,run,result);
 return await providerResult(env,result,result.dispatch_submission_enabled);
}
async function timeoutAudit(env,dispatch){
 if(!/^[a-f0-9-]{36}$/.test(dispatch||''))return reply({detail:'Invalid dispatch scope'},400);
 const row=await env.DB.prepare("SELECT d.dispatch_id,d.workflow_run_id,d.state AS dispatch_state,t.task_id,t.state AS task_state,t.outcome,t.lease_until,t.launch_started, i.state AS intent_state,CASE WHEN i.armed_at IS NULL THEN 0 ELSE 1 END AS click_authorized,CASE WHEN i.state='CONFIRMED' THEN 1 ELSE 0 END AS receipt_confirmed FROM event_continuous_dispatch d JOIN event_application_tasks t ON t.task_id=d.task_id LEFT JOIN event_submission_intents i ON i.task_id=t.task_id WHERE d.dispatch_id=?").bind(dispatch).first();
 if(!row)return reply({detail:'Exact dispatch not found'},404);
 return reply({mode:'read_only_timeout_audit',applications_enabled:false,record:row});
}
async function freshOwnerDispatch(env,dispatch=null,run=null){
 if(env.EVENT_OWNER_URL_BATCH_ENABLED!=='1')return false;
 const sql="SELECT d.task_id FROM event_continuous_dispatch d JOIN event_application_tasks t ON t.task_id=d.task_id WHERE d.scope='manual' AND d.state IN ('running','invoking') AND t.state='QUEUED' AND t.stop_requested=0 AND (t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND t.resume_lease IS NULL)"+(dispatch===null?"":" AND d.dispatch_id=? AND d.workflow_run_id=?")+" LIMIT 1";
 const stmt=env.DB.prepare(sql);
 return Boolean(await (dispatch===null?stmt:stmt.bind(dispatch,run)).first());
}
export async function onRequestGet({env,request}){
 let stage='configuration';
 try{
  const query=new URL(request?.url||'https://autonomous-career-agent-cloud.pages.dev');
  if(query.searchParams.has('timeout_audit'))return await timeoutAudit(env,query.searchParams.get('timeout_audit'));
  if(query.searchParams.has('dispatch_id'))return await pollDispatch(env,query);
  if(query.searchParams.get('dispatch_audit')==='1'){
   const diagnostic=await dispatchDiagnostics(env);
   if(!diagnostic)return reply({detail:'Dispatch diagnostic unavailable'},503);
   return reply({mode:'read_only_dispatch_audit',applications_enabled:false,diagnostic});
  }
  if(query.searchParams.get('audit')==='1')return await auditRuntime(env);
  const origin=runtime(env);
  if(query.searchParams.get('provider')==='apify'){
   const c=apifyConfig(env);
   const info=await fetch('https://api.apify.com/v2/actors/'+c.actor,{headers:{Authorization:'Bearer '+c.key,'User-Agent':'CareerAgent-Bounded-Control/1.0'},redirect:'manual',signal:AbortSignal.timeout(15000)});
   const actor=info.ok?(await info.json()).data:null;
   const privateActor=actor?.id===c.actor&&actor?.isPublic===false;
   return reply({ready:privateActor,provider:'apify',private_actor:privateActor,build:c.build,applications_enabled:false,scope:'credentials_only; execution remains fenced separately'},privateActor?200:503);
  }
  stage='railway_health';
  const response=await fetch(origin+'/health',{redirect:'manual',signal:AbortSignal.timeout(60000)});
  const data=response.ok?await response.json():null;
  if(data?.mode!=='bounded_fill_only'||data?.engine_present!==true||data?.applications_enabled!==false)return reply({ready:false,detail:'Bounded engine deployment is not ready'},503);
  stage='legacy_lane_schema';
  const legacy=await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first();
  if(legacy.n)return reply({ready:false,detail:'Legacy task lane is occupied'},409);
  stage='uncertain_execution_fence';
  const unsafe=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0").first();
  if(unsafe.n&&!await freshOwnerDispatch(env))return reply({ready:false,detail:'Uncertain execution requires reconciliation; queued work preserved',applications_enabled:false},409);
  stage='event_task_schema';
  const queue=await env.DB.prepare("SELECT SUM(CASE WHEN state='QUEUED' THEN 1 ELSE 0 END) AS queued, SUM(CASE WHEN state='CLAIMED' THEN 1 ELSE 0 END) AS claimed FROM event_application_tasks").first();
  let selection={};
  if(query.searchParams.get('selection')==='1'){
   stage='selection_history';
   const prior=await env.DB.prepare("SELECT job_key,json_extract(payload,'$.job_url') AS job_url,json_extract(payload,'$.target_url') AS target_url,json_extract(payload,'$.company') AS company FROM event_application_tasks ORDER BY updated_at DESC,task_id DESC LIMIT 10001").all();
   if(!prior.success||!Array.isArray(prior.results)||prior.results.length>10000)return reply({ready:false,detail:'Selection history unavailable',stage},503);
   selection={selection_exclusions:prior.results};
  }
  return reply({ready:true,mode:'bounded_fill_only',applications_enabled:false,independent_worker_key:true,queued_tasks:queue.queued||0,claimed_tasks:queue.claimed||0,...selection});
 }catch{return reply({ready:false,detail:'Event runtime configuration or schema unavailable',stage,configuration_checks:{event_enabled:env.EVENT_PREVIEW_ENABLED==='1',db_bound:!!env.DB,owner_key_ready:String(env.EVENT_OWNER_KEY||'').length>=32,worker_key_ready:String(env.EVENT_WORKER_KEY||'').length>=32,keys_independent:!!env.EVENT_OWNER_KEY&&env.EVENT_OWNER_KEY!==env.EVENT_WORKER_KEY,runner_key_ready:String(env.RAILWAY_RUNNER_API_KEY||'').length>=32}},503);}
}
// A new explicitly requested fill-only preview may reuse a prior *completed dry-run*
 // review. It never resumes an expired tab or grants submission permission.
export async function requeueReviewedPreview(env,previous,candidate,workspaceId,exactTarget,history){
 if(!workspaceId||!exactTarget||!matchesManualTarget(exactTarget,candidate)||previous.attempt>=3||previous.launch_started!==1||previous.stop_requested!==0||!((previous.state==='ACTION_REQUIRED'&&previous.outcome==='ATS_REVIEW_READY')||(previous.state==='DRY_RUN_READY'&&previous.outcome==='READY_TO_SUBMIT')))return false;
 const old=JSON.parse(previous.payload);
 if(old.mode!=='dry_run'||old.source==='owner_url'||old.parked_resume||!matchesManualTarget(exactTarget,old)||!['job_key','source','title','company','job_url','target_url','profile_platform'].every(k=>old[k]===candidate[k]))return false;
 if(!history?.success||!Array.isArray(history.results)||history.results.length>10000||history.results.some(x=>['APPLIED','SUBMITTED','ALREADY_APPLIED','CONFIRMED','EXTERNAL_SUBMITTED'].includes(String(x.status).trim().toUpperCase())&&(samePosting(x.url,old.job_url)||samePosting(x.url,old.target_url))))return false;
 const p=await normalize({...old,verified_at:candidate.verified_at,eligible:true,verified:true},env);
 const payload=JSON.stringify(p),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload))),x=>x.toString(16).padStart(2,'0')).join('');
 // Require the current reserved exact workspace, unchanged original row, no prior
 // submission intent of any kind, and no other live work. Existing attempt
 // history trigger preserves the old review; this is not a second vacancy row.
 const row=await env.DB.prepare(`UPDATE event_application_tasks SET state='QUEUED',origin='manual',payload=?,payload_hash=?,lease=NULL,lease_until=NULL,outcome=NULL,retry_after=0,launch_started=0,resume_lease=NULL,resume_url=NULL,last_verified_at=NULL,updated_at=?
 WHERE task_id=? AND payload_hash=? AND attempt=? AND attempt<3 AND stop_requested=0 AND launch_started=1
 AND ((state='ACTION_REQUIRED' AND outcome='ATS_REVIEW_READY') OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT'))
 AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id OR i.state='RESERVED')
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE (state IN ('QUEUED','CLAIMED') OR (state='UNKNOWN_OUTCOME' AND stop_requested=0)))
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))
 AND EXISTS(SELECT 1 FROM visible_fill_requests v JOIN visible_fill_targets x ON x.workspace_id=v.workspace_id WHERE v.workspace_id=? AND v.status='executing' AND x.job_url=?)
 RETURNING task_id`).bind(payload,hash,Math.floor(Date.now()/1000),previous.task_id,previous.payload_hash,previous.attempt,workspaceId,exactTarget).first();
 return Boolean(row);
}
export async function onRequestPost({request,env}){
 let origin;try{origin=runtime(env);}catch{return reply({detail:'Event runtime not configured'},503);}
 if(env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Native and fill-only lanes must not overlap'},409);
 const text=await request.text();if(text.length>8500000)return reply({detail:'State limit'},413);
 let body;try{body=JSON.parse(text);}catch{return reply({detail:'Invalid JSON'},400);}
 if(!body||Object.keys(body).some(k=>!['operation','confirm_fill_only','private_bundle','bundle_key','candidate','provider','workspace_id','dispatch_id','workflow_run_id'].includes(k))||body.operation!=='fill_only'||body.confirm_fill_only!==true||typeof body.private_bundle!=='string'||body.private_bundle.length>8000000||typeof body.bundle_key!=='string'||!/^[-_a-zA-Z0-9]{43}=$/.test(body.bundle_key))return reply({detail:'Bounded fill-only packet required'},400);
 const provider=body.provider||'railway';if(body.workspace_id!==undefined&&(provider!=='railway'||typeof body.workspace_id!=='string'||! /^[a-f0-9]{32}$/.test(body.workspace_id)))return reply({detail:'Invalid visible workspace'},400);
 if(!['railway','apify'].includes(provider))return reply({detail:'Unsupported bounded provider'},400);
 const scoped=body.dispatch_id!==undefined||body.workflow_run_id!==undefined;
 if(scoped&&((env.EVENT_CONTINUOUS_WAKE_ENABLED!=='1'&&env.EVENT_OWNER_URL_BATCH_ENABLED!=='1')||provider!=='railway'||body.workspace_id||body.candidate||typeof body.dispatch_id!=='string'||!/^[a-f0-9-]{36}$/.test(body.dispatch_id)||typeof body.workflow_run_id!=='string'||!/^[0-9]{1,24}$/.test(body.workflow_run_id)))return reply({detail:'Invalid continuous dispatch scope'},400);
 if(!scoped&&(env.EVENT_CONTINUOUS_WAKE_ENABLED==='1'||env.EVENT_OWNER_URL_BATCH_ENABLED==='1')){
  const pending=await env.DB.prepare("SELECT dispatch_id FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked') LIMIT 1").first();
  if(pending)return reply({detail:'Continuous dispatch is active or requires reconciliation'},409);
 }
 if(provider==='apify'){try{apifyConfig(env);}catch{return reply({detail:'Private Actor is not configured'},503);}}
 const active=await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first();
 if(active.n)return reply({detail:'Legacy native lane is active; nothing launched'},409);
 const unsafe=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0").first();
 const freshOwner=scoped&&await freshOwnerDispatch(env,body.dispatch_id,body.workflow_run_id);
 if(unsafe.n&&!freshOwner)return reply({detail:'Uncertain execution requires reconciliation; no provider invoked'},409);
 if(provider==='apify'){
  const budget=await apifyBudget(env.APIFY_VALIDATION_TOKEN);
  if(!budget.can_reserve_one_run)return reply({detail:'Apify free-credit balance or idle capacity not verified; no execution sent',budget},409);
 }
 let history,exactTarget=null;
 if(body.workspace_id){
  history=await env.DB.prepare('SELECT url,status FROM applications LIMIT 10001').all();
  if(!history.success||history.results.length>10000)return reply({detail:'Shared history unavailable; no provider invoked'},503);
  // Recheck the exact owner-created workspace immediately before mutating the queue.
  try{
   const row=await env.DB.prepare("SELECT status FROM visible_fill_requests WHERE workspace_id=?").bind(body.workspace_id).first();
   if(!row||row.status!=='accepted')return reply({detail:'No accepted workspace request'},409);
   if(!body.candidate)return reply({detail:'Visible execution requires a verified candidate'},400);
   await env.DB.prepare(targetSchema).run();
   const target=await env.DB.prepare('SELECT job_url FROM visible_fill_targets WHERE workspace_id=?').bind(body.workspace_id).first();
   exactTarget=target?.job_url||null;
   if(target&&!matchesManualTarget(target.job_url,body.candidate))return reply({detail:'Candidate does not match owner-selected URL'},409);
   const r=await fetch(origin+'/workspace/available',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({workspace_id:body.workspace_id})});
   if(!r.ok||!(await r.json()).available)return reply({detail:'Workspace no longer available'},409);
   const reserved=await env.DB.prepare("UPDATE visible_fill_requests SET status='executing' WHERE workspace_id=? AND status='accepted' RETURNING workspace_id").bind(body.workspace_id).first();
   if(!reserved)return reply({detail:'Visible workspace already reserved'},409);
  }catch{return reply({detail:'Workspace preflight unavailable'},503)}
 }
 if(body.candidate){
  const outstanding=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state IN ('QUEUED','CLAIMED')").first();
  if(outstanding.n)return reply({detail:'Drain existing event work before a one-off candidate'},409);
  const previous=await env.DB.prepare('SELECT task_id,state,outcome,launch_started,attempt,payload,payload_hash,stop_requested FROM event_application_tasks WHERE job_key=?').bind(body.candidate.job_key).first();
  let gatewayBody={action:'enqueue',origin:'manual',job:body.candidate};
  let reused=false;
  if(previous){
   if(body.workspace_id&&exactTarget){try{reused=await requeueReviewedPreview(env,previous,body.candidate,body.workspace_id,exactTarget,history);}catch{return reply({detail:'Reviewed preview continuation unavailable; original history retained'},409);}}
   const old=JSON.parse(previous.payload);
   if(!reused&&(previous.state!=='BLOCKED'||previous.launch_started!==0||previous.attempt>=3||!['JOB_REVERIFICATION_FAILED','STALE_VERIFICATION'].includes(previous.outcome)||!['job_key','source','title','company','job_url','target_url','profile_platform'].every(k=>old[k]===body.candidate[k])))return reply({detail:'Existing task requires reconciliation; no duplicate or uncertain retry'},409);
   // Only known prelaunch verification failures, never an uncertain browser outcome.
   gatewayBody={action:'restart_reconciled',task_id:previous.task_id,reconciled:true,verified:true,restart_confirmed:true,verified_at:body.candidate.verified_at};
  }
  const enqueue=reused?reply({reused:true},202):await handle({env,request:new Request('https://autonomous-career-agent-cloud.pages.dev/api/automation/event-preview',{method:'POST',headers:{'X-Event-Key':env.EVENT_OWNER_KEY,'Content-Type':'application/json'},body:JSON.stringify(gatewayBody)})},'owner');
  if(!enqueue.ok)return reply({detail:'Verified candidate was rejected by the original gateway'},enqueue.status);
 }
 // Authoritative history is provided in memory; never restore an old DB over D1.
 if(freshOwner)history={success:true,results:[]};
 else if(!history)history=await env.DB.prepare('SELECT url,status FROM applications LIMIT 10001').all();
 if(!history.success||history.results.length>10000)return reply({detail:'Shared history unavailable; no provider invoked'},503);
 try{
  let reservation=null;
  if(scoped){
   reservation=await env.DB.prepare("UPDATE event_continuous_dispatch SET state='invoking',updated_at=? WHERE dispatch_id=? AND workflow_run_id=? AND state='running' AND ((scope='continuous' AND ?=1 AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1) AND EXISTS(SELECT 1 FROM event_application_tasks WHERE origin='continuous' AND state='QUEUED' AND stop_requested=0)) OR (scope='manual' AND ?=1 AND EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id=event_continuous_dispatch.task_id AND origin='manual' AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)) AND state='QUEUED' AND stop_requested=0))) RETURNING dispatch_id,scope,task_id").bind(Math.floor(Date.now()/1000),body.dispatch_id,body.workflow_run_id,env.EVENT_CONTINUOUS_WAKE_ENABLED==='1'?1:0,env.EVENT_OWNER_URL_BATCH_ENABLED==='1'?1:0).first();
   if(!reservation||!['continuous','manual'].includes(reservation.scope))return reply({detail:'Scoped dispatch unavailable'},409);
  }
  const parkedResume=scoped&&reservation?.scope==='manual'?await env.DB.prepare("SELECT task_id FROM event_application_tasks WHERE task_id=? AND state='QUEUED' AND (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)").bind(reservation.task_id).first():null;
  const ledger=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='event_submission_intents'").first();
  const intents=ledger?await env.DB.prepare("SELECT state FROM event_submission_intents WHERE state='RESERVED' LIMIT 1").first():null;
  if(intents&&!freshOwner)return reply({detail:'Unresolved submission intent; reconcile before launching another job'},409);
  const policy=ledger&&env.EVENT_AUTO_SUBMIT_ENABLED==='1'&&scoped&&provider==='railway'?await env.DB.prepare("SELECT enabled FROM event_submission_policy WHERE singleton=1").first():null;
  const manualConsent=policy?.enabled===1&&reservation?.scope==='manual'?await env.DB.prepare("SELECT task_id FROM event_application_tasks WHERE task_id=? AND origin='manual' AND state='QUEUED' AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)) AND json_extract(payload,'$.owner_authorized_submit')=1").bind(reservation.task_id).first():null;
  const submissionEnabled=policy?.enabled===1&&(reservation?.scope==='continuous'||Boolean(manualConsent));
  if(ledger&&!freshOwner){
   const receipts=await env.DB.prepare("SELECT json_extract(t.payload,'$.target_url') AS url,'SUBMITTED' AS status FROM event_submission_intents i JOIN event_application_tasks t ON t.task_id=i.task_id WHERE i.state='CONFIRMED' LIMIT 10001").all();
   if(!receipts.success||history.results.length+receipts.results.length>10000)return reply({detail:'Confirmed application history unavailable'},503);
   history.results.push(...receipts.results);
  }
  const packet={...(submissionEnabled?{submission_enabled:true}:{}),operation:'fill_only',control_origin:'https://autonomous-career-agent-cloud.pages.dev',worker_key:env.EVENT_WORKER_KEY,private_bundle:body.private_bundle,bundle_key:body.bundle_key,history:history.results,...(body.workspace_id?{workspace_id:body.workspace_id}:{}),...(scoped?{claim_origin:reservation.scope,...(reservation.scope==='manual'?{claim_task_id:reservation.task_id,...(parkedResume?{resume_parked:true}:{})}:{})}:{})};
  // Scoped workflows use one accepted launch followed by separate result reads.
  if(scoped){
   const accepted=await fetch(origin+'/execute-start',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json','X-Dispatch-Id':body.dispatch_id},body:JSON.stringify(packet)});
   if(accepted.status===202)return reply({status:'RUNNING'},202);
   return reply({status:'UNKNOWN_OUTCOME',detail:'Provider acknowledgement unavailable; do not retry automatically',upstream_status:accepted.status},502);
  }
  const response=provider==='apify'?await runApify(env,packet):await fetch(origin+'/execute',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(180000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(packet)});
  if(!response.ok){
   let diagnostic={};try{diagnostic=await response.json();}catch{}
   const safe=v=>typeof v==='string'&&/^[A-Za-z_]{1,80}$/.test(v)?v:null;
   return reply({status:'UNKNOWN_OUTCOME',detail:'Provider did not acknowledge a completed task; do not retry automatically',upstream_status:response.status,provider_run_id:runIdValid(diagnostic.provider_run_id)?diagnostic.provider_run_id:null,provider_run_status:safe(diagnostic.provider_run_status),provider_usage_total_usd:money(diagnostic.provider_usage_total_usd),upstream_edge_fallback:response.headers.get('x-railway-fallback')==='true',upstream_failure_class:diagnostic.message==='Application failed to respond'?'railway_edge_unreachable':null,worker_error_type:safe(diagnostic.error_type),worker_stage:safe(diagnostic.worker_stage),worker_http_status:Number.isInteger(diagnostic.worker_http_status)?diagnostic.worker_http_status:null},502);
  }
  return await providerResult(env,await response.json(),Boolean(ledger&&submissionEnabled));
 }catch{return reply({status:'UNKNOWN_OUTCOME',detail:'Provider acknowledgement unavailable; do not retry automatically'},502);}
}
