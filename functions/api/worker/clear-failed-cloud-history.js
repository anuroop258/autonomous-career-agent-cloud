// One-time owner-authorized cleanup of old unsubmitted cloud execution rows.
// No launch, no native/offline application mutation, no receipt/intent deletion.
// Karya worker termination: Railway 13:15:41Z, failed Actions 47827985049,
// no intent/armed click in production audit 47831439339, old deployment removed.
const TASK='959f9ec8-39c3-4073-9f1a-2a0e7dac6744',DISPATCH='b772fa45-5d9b-4028-83b1-e7254052afb2';
const cutoff=1796650800;
const candidate=`SELECT t.task_id,t.job_key FROM event_application_tasks t
 WHERE t.created_at<=${cutoff} AND t.updated_at<=${cutoff}
 AND (t.lease_until IS NULL OR t.lease_until<=?)
 AND (t.state IN ('ACTION_REQUIRED','BLOCKED','UNKNOWN_OUTCOME','DRY_RUN_READY','CANCELLED') OR (t.task_id='${TASK}' AND t.state='CLAIMED'))
 AND coalesce(t.outcome,'') NOT IN ('SUBMITTED','ALREADY_APPLIED','DUPLICATE_BLOCKED','UNEXPECTED_SUBMISSION','SUBMISSION_UNCERTAIN','SUBMISSION_AUTHORIZATION_UNCERTAIN')
 AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=t.task_id)
 AND NOT EXISTS(SELECT 1 FROM applications a WHERE upper(trim(a.status)) IN ('APPLIED','SUBMITTED','CONFIRMED','ALREADY_APPLIED','EXTERNAL_SUBMITTED') AND a.url IN (json_extract(t.payload,'$.target_url'),json_extract(t.payload,'$.job_url')))`;
const guard=`NOT EXISTS(SELECT 1 FROM event_automation_control WHERE enabled=1)
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' AND (task_id<>'${TASK}' OR lease_until IS NULL OR lease_until>?))
 AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE state='RESERVED')
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked') AND NOT(coalesce(dispatch_id,'')='${DISPATCH}' AND coalesce(task_id,'')='${TASK}' AND coalesce(workflow_run_id,'')='47827985049' AND state='blocked'))`;
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private'}});
export async function clearFailed(db,t){
 const row=await db.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE 0 END AS ready").bind(t).first();
 if(row?.ready!==1)return {blocked:true};
 const result=await db.batch([
  db.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE json('cleanup guard failed') END").bind(t),
  db.prepare("DELETE FROM event_attempt_history WHERE task_id IN (SELECT task_id FROM ("+candidate+"))").bind(t),
  db.prepare("DELETE FROM event_application_receipts WHERE job_key IN (SELECT job_key FROM ("+candidate+"))").bind(t),
  db.prepare("UPDATE event_continuous_dispatch SET state='finished',task_id=NULL,result='owner_cleared_unsubmitted_execution',updated_at=? WHERE task_id IN (SELECT task_id FROM ("+candidate+"))").bind(t,t),
  db.prepare("DELETE FROM event_application_tasks WHERE task_id IN (SELECT task_id FROM ("+candidate+"))").bind(t)
 ]);
 if(result.length!==5||result.some(x=>!x.success))throw Error('Unconfirmed cleanup');
 const left=await db.prepare("SELECT COUNT(*) n FROM ("+candidate+")").bind(t).first();
 const remaining=await db.prepare("SELECT state,outcome,COUNT(*) n FROM event_application_tasks GROUP BY state,outcome").all();
 return {cleared:result[4].meta?.changes,attempt_history_removed:result[1].meta?.changes,remaining_eligible:left.n,remaining:remaining.results};
}
export async function onRequestPost({env,request}){
 if(new URL(request.url).origin!=='https://autonomous-career-agent-cloud.pages.dev')return reply({detail:'Production only'},403);
 // The existing worker-route middleware requires the private integration key.
 const key=env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'';
 if(key.length<32||request.headers.get('X-API-Key')!==key)return reply({detail:'Unauthorized'},401);
 try{
  const b=await request.json();
  if(b?.confirm!=='CLEAR_FAILED_CLOUD_EXECUTIONS_20261207'||Object.keys(b).length!==1)return reply({detail:'Invalid confirmation'},400);
  const result=await clearFailed(env.DB,Math.floor(Date.now()/1000));
  return reply(result,result.blocked?409:200);
 }catch{return reply({detail:'Cleanup not verified'},503);}
}
