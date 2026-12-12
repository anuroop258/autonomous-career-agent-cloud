// An ended application is isolated by vacancy, never reset or automatically replayed.
import {providerIdentity} from './submission_contract.js';
export const isolationCandidate=`SELECT d.dispatch_id,d.workflow_run_id,d.state AS dispatch_state,d.updated_at AS dispatch_updated,t.task_id,t.payload,t.state AS task_state,t.outcome,t.lease_until
 FROM event_continuous_dispatch d JOIN event_application_tasks t ON t.task_id=d.task_id
 WHERE d.scope IN ('manual','continuous') AND d.state IN ('blocked','invoking','running') AND d.updated_at<=?
 AND t.state IN ('CLAIMED','UNKNOWN_OUTCOME','BLOCKED','ACTION_REQUIRED','DRY_RUN_READY','CANCELLED') AND t.lease_until<=?
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' AND task_id<>t.task_id)
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 ORDER BY d.updated_at LIMIT 1`;
export async function isolateEndedApplication(env,fetcher=fetch,t=Math.floor(Date.now()/1000),expectedDispatch=null){
 if(!env.DB||!env.GH_DISPATCH_TOKEN||env.GH_REPO_OWNER!=='anuroop258'||env.GH_REPO_NAME!=='autonomous-career-agent-cloud')return false;
 try{
  const d=await env.DB.prepare(isolationCandidate).bind(t-300,t).first();
  if(!d||(expectedDispatch&&d.dispatch_id!==expectedDispatch)||!/^\d{1,24}$/.test(String(d.workflow_run_id))||!providerIdentity(JSON.parse(d.payload).target_url))return false;
  const response=await fetcher('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+d.workflow_run_id,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-vacancy-isolation'}});
  if(!response.ok)return false;
  const run=await response.json();
  if(String(run.id)!==String(d.workflow_run_id)||run.status!=='completed'||!run.conclusion||run.event!=='workflow_dispatch'||run.display_title!=='Continuous fill '+d.dispatch_id||run.repository?.full_name!=='anuroop258/autonomous-career-agent-cloud')return false;
  // A completed Actions run alone is not proof that its detached Railway
  // worker stopped. Require the exact retained terminal result for stale claims.
  if(d.task_state==='CLAIMED'){
   let origin;try{const url=new URL(env.RAILWAY_RUNNER_URL||'');if(url.protocol!=='https:'||!/^[-a-z0-9]+\.up\.railway\.app$/.test(url.hostname)||url.pathname!=='/'||url.port||url.username||url.password||url.search||url.hash)return false;origin=url.origin;}catch{return false;}
   if(String(env.RAILWAY_RUNNER_API_KEY||'').length<32)return false;
   const result=await fetcher(origin+'/execute-result/'+d.dispatch_id,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY}});
   if(![200,502].includes(result.status))return false;
   const terminal=await result.json();
   if(!terminal||typeof terminal.status!=='string'||terminal.status==='RUNNING'||terminal.status==='IDLE')return false;
  }
  const guard=`EXISTS(SELECT 1 FROM (${isolationCandidate}) WHERE dispatch_id=? AND workflow_run_id=? AND dispatch_updated=? AND task_id=? AND task_state=? AND outcome IS ? AND lease_until=?)`;
  const args=[t-300,t,d.dispatch_id,d.workflow_run_id,d.dispatch_updated,d.task_id,d.task_state,d.outcome,d.lease_until];
  const result=await env.DB.batch([
   env.DB.prepare(`SELECT CASE WHEN ${guard} THEN 1 ELSE json('isolation state changed') END`).bind(...args),
   env.DB.prepare(`UPDATE event_application_tasks SET stop_requested=1, state=CASE WHEN EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id AND i.state='CONFIRMED') THEN 'BLOCKED' WHEN state='CLAIMED' AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id AND i.armed_at IS NOT NULL) THEN 'BLOCKED' WHEN state='CLAIMED' THEN 'UNKNOWN_OUTCOME' ELSE state END, outcome=CASE WHEN EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id AND i.state='CONFIRMED') THEN 'SUBMITTED' WHEN state='CLAIMED' AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id AND i.armed_at IS NOT NULL) THEN 'WORKER_TIMEOUT_BEFORE_CLICK' WHEN state='CLAIMED' THEN 'SUBMISSION_UNCERTAIN' ELSE outcome END WHERE task_id=? AND state=? AND lease_until=?`).bind(d.task_id,d.task_state,d.lease_until),
   // Expired lease + terminated workflow: this permit can never arm another click.
   // Preserve its identity, armed timestamp, receipt evidence and unique constraints.
   env.DB.prepare("UPDATE event_submission_intents SET state='UNCERTAIN',updated_at=? WHERE task_id=? AND state='RESERVED'").bind(t,d.task_id),
   env.DB.prepare("UPDATE event_continuous_dispatch SET state='finished',result=CASE WHEN json_valid(result) THEN json_set(result,'$.ack','application_isolated_no_retry') ELSE 'application_isolated_no_retry' END,updated_at=? WHERE dispatch_id=? AND workflow_run_id=? AND state=? AND updated_at=?").bind(t,d.dispatch_id,d.workflow_run_id,d.dispatch_state,d.dispatch_updated)
  ]);
  return result.length===4&&result.every(r=>r.success)&&result[3].meta?.changes===1;
 }catch{return false;} // Unverifiable worker status never releases the shared lane.
}
