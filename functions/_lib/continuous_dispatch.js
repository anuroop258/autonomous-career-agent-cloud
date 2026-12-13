import {reconcileCompletedDispatch} from './completed_dispatch.js';
// Shared D1 outbox. Owner URL batches and discovered vacancies use the same single execution lane.
import {batchEnabled} from './owner_url_batch.js';
const response=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const valid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
const runId=v=>typeof v==='string'&&/^[0-9]{1,24}$/.test(v);
const now=()=>Math.floor(Date.now()/1000);
const eq=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
export function configured(env,scope='continuous'){
 const cap=Number(env.CONTINUOUS_DAILY_RUN_CAP||'1');
 return !!env.DB&&env.EVENT_PREVIEW_ENABLED==='1'&&(scope==='manual'?batchEnabled(env):scope==='continuous'&&env.EVENT_CONTINUOUS_WAKE_ENABLED==='1')&&env.OWNER_NATIVE_PORTAL_RUNS_ENABLED!=='1'&&env.GH_REPO_OWNER==='anuroop258'&&env.GH_REPO_NAME==='autonomous-career-agent-cloud'&&!!env.GH_DISPATCH_TOKEN&&Number.isInteger(cap)&&cap>=1&&cap<=100;
}
export const activeDispatchSql="SELECT dispatch_id,state FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked') LIMIT 1";
export const reserveSql=`INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at)
 SELECT ?,'dispatching',?,? WHERE EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)
 AND EXISTS(SELECT 1 FROM event_application_tasks WHERE origin='continuous' AND state='QUEUED' AND stop_requested=0 AND retry_after<=?)
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE (state='CLAIMED' OR (state='UNKNOWN_OUTCOME' AND stop_requested=0)) OR (origin='manual' AND state='QUEUED'))
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))
 AND (SELECT COUNT(*) FROM event_continuous_dispatch WHERE created_at>?)<?
 ON CONFLICT DO NOTHING RETURNING dispatch_id`;
export const manualReserveSql=`INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at,scope,task_id)
 SELECT ?,'dispatching',?,?,'manual',t.task_id FROM event_application_tasks t
 WHERE t.origin='manual' AND ((json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_authorized_fill')=1) OR (json_extract(t.payload,'$.parked_resume')=1 AND t.resume_lease IS NOT NULL)) AND t.state='QUEUED' AND t.stop_requested=0 AND t.retry_after<=?
 AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND t.resume_lease IS NULL) OR NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0))
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' OR (origin='manual' AND state='QUEUED' AND COALESCE(json_extract(payload,'$.source'),'')<>'owner_url' AND COALESCE(json_extract(payload,'$.parked_resume'),0)<>1))
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))
 AND (SELECT COUNT(*) FROM event_continuous_dispatch WHERE created_at>?)<?
 ORDER BY t.created_at,t.rowid LIMIT 1 ON CONFLICT DO NOTHING RETURNING dispatch_id,task_id`;

// Recover only a first attempt which never obtained begin authorization. An
// expired lease cannot begin; never recover a launched task or submission intent.
// No active execution lane may coexist with this transition. Preserve history
// and permanently stop this attempt rather than silently retrying the vacancy.
export const recoverPrelaunchSql=`UPDATE event_application_tasks SET state='BLOCKED',outcome='PRELAUNCH_LEASE_EXPIRED',stop_requested=1,updated_at=?
 WHERE task_id=(SELECT t.task_id FROM event_application_tasks t WHERE
 (t.state='CLAIMED' OR (t.state='UNKNOWN_OUTCOME' AND t.outcome='LEASE_EXPIRED'))
 AND t.attempt=1 AND t.launch_started=0 AND t.resume_lease IS NULL AND t.lease IS NOT NULL AND t.lease_until<=?
 AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=t.task_id)
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks o WHERE o.task_id<>t.task_id AND o.state='CLAIMED')
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))
 ORDER BY t.lease_until LIMIT 1) RETURNING task_id`;

// Read-only, aggregate diagnostics: no payloads, leases, tokens or task identifiers.
export async function dispatchDiagnostics(env,t=now()){
 const row=await env.DB.prepare(`SELECT
 (SELECT COUNT(*) FROM event_automation_control WHERE singleton=1 AND enabled=1) AS enabled,
 (SELECT COUNT(*) FROM event_application_tasks WHERE origin='continuous' AND state='QUEUED' AND stop_requested=0 AND retry_after<=?) AS continuous_ready,
 (SELECT COUNT(*) FROM event_application_tasks WHERE origin='manual' AND state='QUEUED') AS manual_queued,
 (SELECT COUNT(*) FROM event_application_tasks WHERE origin='manual' AND state='QUEUED' AND stop_requested=0 AND retry_after<=? AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL))) AS manual_ready,
 (SELECT COUNT(*) FROM event_application_tasks WHERE state='CLAIMED') AS claimed,
 (SELECT COUNT(*) FROM event_application_tasks WHERE state='CLAIMED' AND lease_until<=?) AS expired_claims,
 (SELECT COUNT(*) FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME') AS unknown_outcomes,
 (SELECT COUNT(*) FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0) AS unisolated_outcomes,
 (SELECT COUNT(*) FROM tasks WHERE status IN ('queued','running','stopping')) AS native_active,
 (SELECT COUNT(*) FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing')) AS visible_active,
 (SELECT COUNT(*) FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked')) AS dispatch_active,
 (SELECT COUNT(*) FROM event_continuous_dispatch WHERE state='blocked') AS dispatch_blocked,
 (SELECT COUNT(*) FROM event_continuous_dispatch WHERE created_at>?) AS used_24h`).bind(t,t,t,t-86400).first();
 if(!row||!Object.values(row).every(v=>Number.isSafeInteger(v)&&v>=0))return null;
 const cap=Number(env.CONTINUOUS_DAILY_RUN_CAP||'1'),reasons=[];
 if((row.unisolated_outcomes??row.unknown_outcomes)>0)reasons.push('UNKNOWN_APPLICATION_OUTCOME');
 if(row.expired_claims)reasons.push('EXPIRED_APPLICATION_LEASE');
 if(row.claimed>row.expired_claims)reasons.push('APPLICATION_CLAIMED');
 if(row.native_active)reasons.push('NATIVE_EXECUTION_ACTIVE');
 if(row.visible_active)reasons.push('VISIBLE_EXECUTION_ACTIVE');
 if(row.dispatch_blocked)reasons.push('PREVIOUS_WORKER_FINISHING');
 else if(row.dispatch_active)reasons.push('DISPATCH_ACTIVE');
 if(row.used_24h>=cap)reasons.push('DAILY_DISPATCH_LIMIT_REACHED');
 if(row.manual_queued>row.manual_ready)reasons.push('MANUAL_QUEUE_NOT_READY');
 if(!row.enabled)reasons.push('CONTINUOUS_STOPPED');
 if(!row.continuous_ready&&!row.manual_ready)reasons.push('NO_READY_VACANCY');
 if(!configured(env)&&!configured(env,'manual'))reasons.push('DISPATCH_NOT_CONFIGURED');
 return {counts:row,reasons};
}

export async function wake(env,fetcher=fetch){
 if(!configured(env)&&!configured(env,'manual'))return response({status:'disabled'},503);
 await reconcileCompletedDispatch(env,fetcher);
 const db=env.DB,t=now(),id=crypto.randomUUID(),cap=Number(env.CONTINUOUS_DAILY_RUN_CAP||'1');
 let scope='manual';
 let row=configured(env,'manual')?await db.prepare(manualReserveSql).bind(id,t,t,t,t-86400,cap).first():null;
 if(!row&&configured(env)){scope='continuous';row=await db.prepare(reserveSql).bind(id,t,t,t,t-86400,cap).first();}
 if(!row){
  // An expired, never-launched task can otherwise deadlock reserve forever:
  // claim() cannot be called until a reservation exists.
  let recovered=null;try{recovered=await db.prepare(recoverPrelaunchSql).bind(t,t).first();}catch{}
  if(recovered?.task_id){
   scope='manual';
   row=configured(env,'manual')?await db.prepare(manualReserveSql).bind(id,t,t,t,t-86400,cap).first():null;
   if(!row&&configured(env)){scope='continuous';row=await db.prepare(reserveSql).bind(id,t,t,t,t-86400,cap).first();}
  }
  if(!row){let diagnostic=null;try{diagnostic=await dispatchDiagnostics(env,t);}catch{}
   return response({status:'idle_or_fenced',...(diagnostic?{diagnostic}:{})});
  }
 }
 try{
  const r=await fetcher('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/continuous-fill.yml/dispatches',{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'CareerAgent-continuous-fill','X-GitHub-Api-Version':'2022-11-28'},body:JSON.stringify({ref:'main',inputs:{dispatch_id:id}})});
  // A workflow may start before acknowledgement; never overwrite running state.
  const accepted=r.status===204;
  await db.prepare("UPDATE event_continuous_dispatch SET state=?,result=?,updated_at=? WHERE dispatch_id=? AND state='dispatching'").bind(accepted?'accepted':'blocked',accepted?null:'dispatch_http_'+r.status,now(),id).run();
  return response({status:accepted?'accepted':'blocked',dispatch_id:id,scope},accepted?202:502);
 }catch{
  await db.prepare("UPDATE event_continuous_dispatch SET state='blocked',result='dispatch_ack_unknown',updated_at=? WHERE dispatch_id=? AND state='dispatching'").bind(now(),id).run();
  return response({status:'blocked',dispatch_id:id},502);
 }
}
export async function handle({request,env},role){
 if(role==='owner'&&!eq(env.EVENT_OWNER_KEY,request.headers.get('X-Event-Key')||''))return response({detail:'Unauthorized'},401);
 if(!env.DB)return response({detail:'Ledger unavailable'},503);
 if(request.method==='GET'&&role==='owner'){
  try{return response({enabled:configured(env),active:await env.DB.prepare(activeDispatchSql).first()});}catch{return response({detail:'Ledger unavailable'},503);}
 }
 if(request.method!=='POST')return response({detail:'Method not allowed'},405);
 let b;try{const raw=await request.text();if(raw.length>4000)return response({detail:'Too large'},413);b=JSON.parse(raw);}catch{return response({detail:'Invalid request'},400);}
 if(!b||typeof b!=='object')return response({detail:'Invalid request'},400);
 try{
  if(role==='owner'&&b.action==='wake'&&Object.keys(b).length===1)return await wake(env);
  if(role!=='worker'||!valid(b.dispatch_id)||!runId(b.workflow_run_id))return response({detail:'Invalid request'},400);
  const db=env.DB,t=now();
  if(b.action==='start'){
   const reservation=await db.prepare("SELECT scope,task_id FROM event_continuous_dispatch WHERE dispatch_id=? AND state IN ('dispatching','accepted')").bind(b.dispatch_id).first();
   if(!reservation||!configured(env,reservation.scope))return response({detail:'Dispatch disabled or reservation unavailable'},409);
   const row=await db.prepare("UPDATE event_continuous_dispatch SET state='running',workflow_run_id=?,updated_at=? WHERE dispatch_id=? AND scope=? AND state IN ('dispatching','accepted') AND ((scope='continuous' AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) OR (scope='manual' AND EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id=event_continuous_dispatch.task_id AND state='QUEUED' AND origin='manual' AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)) AND stop_requested=0))) RETURNING dispatch_id,scope").bind(b.workflow_run_id,t,b.dispatch_id,reservation.scope).first();
   return row?response({ok:true}):response({detail:'Reservation not authorized'},409);
  }
  if(b.action==='finish'&&['finished','blocked'].includes(b.result)){
   const row=await db.prepare("UPDATE event_continuous_dispatch SET state=?,result=CASE WHEN json_valid(result) THEN json_set(result,'$.ack',?) ELSE ? END,updated_at=? WHERE dispatch_id=? AND workflow_run_id=? AND state IN ('running','invoking') RETURNING dispatch_id,scope").bind(b.result,b.result==='finished'?'verified_fill_only_ack':'review_required',b.result==='finished'?'verified_fill_only_ack':'review_required',t,b.dispatch_id,b.workflow_run_id).first();
   if(!row)return response({detail:'Reservation not active'},409);
   // Wake only after the original workflow has persisted private state and confirmed a terminal result.
   // Ambiguous results retain the existing blocked reservation and never launch another vacancy.
   let next=null;if(b.result==='finished'&&(configured(env)||configured(env,'manual'))){try{next=await (await wake(env)).json();}catch{next={status:'wake_unavailable'};}}
   return response({ok:true,next});
  }
  // A failure before start leaves the outbox active for owner reconciliation.
  return response({detail:'Unsupported action'},400);
 }catch{return response({detail:'Dispatch ledger unavailable'},503);}
}
