import {isolateEndedApplication} from './isolated_application.js';
// Recover lost terminal callbacks, never submission uncertainty or a live worker.
const safe="((t.state='DRY_RUN_READY' AND t.outcome='READY_TO_SUBMIT') OR (t.state='ACTION_REQUIRED' AND t.outcome IN ('ATS_REVIEW_READY','ATS_REVIEW_REQUIRED','CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','RECOVERY_TAB_LOST','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','MANUAL_DISCLOSURES','ATS_TAB_AMBIGUOUS','QUESTION_UNRESOLVED')) OR (t.state='BLOCKED' AND t.outcome IN ('ALREADY_APPLIED','JOB_REVERIFICATION_FAILED','STALE_VERIFICATION','QUESTION_UNRESOLVED','RESUME_TAILORING_REQUIRED','FORM_ERROR')))";
export const completedDispatchCandidates=`SELECT d.dispatch_id,d.workflow_run_id,d.state,d.updated_at,d.task_id FROM event_continuous_dispatch d JOIN event_application_tasks t ON t.task_id=d.task_id
 WHERE d.scope='manual' AND d.state IN ('blocked','running','invoking') AND d.updated_at<=? AND ${safe}
 AND NOT EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=t.task_id OR i.state='RESERVED')
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE (state IN ('CLAIMED','QUEUED') OR (state='UNKNOWN_OUTCOME' AND stop_requested=0)))
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 ORDER BY d.updated_at LIMIT 1`;
export async function reconcileCompletedDispatch(env,fetcher=fetch,t=Math.floor(Date.now()/1000)){
 if(!env.DB||!env.GH_DISPATCH_TOKEN||env.GH_REPO_OWNER!=='anuroop258'||env.GH_REPO_NAME!=='autonomous-career-agent-cloud')return false;
 try{
  const d=await env.DB.prepare(completedDispatchCandidates).bind(t-180).first();
  if(!d)return await isolateEndedApplication(env,fetcher,t);
  if(!/^[a-f0-9-]{36}$/.test(d.dispatch_id)||!/^\d{1,24}$/.test(String(d.workflow_run_id)))return false;
  const r=await fetcher('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+d.workflow_run_id,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-terminal-recovery'}});
  if(!r.ok)return false;
  const run=await r.json();
  // Successful bootstrap exit proves encrypted-state persistence. A failed run,
  // missing acknowledgement or an intent is insufficient evidence for release.
  if(String(run.id)!==String(d.workflow_run_id)||run.status!=='completed'||run.conclusion!=='success'||run.event!=='workflow_dispatch'||run.display_title!=='Continuous fill '+d.dispatch_id||run.repository?.full_name!=='anuroop258/autonomous-career-agent-cloud')return await isolateEndedApplication(env,fetcher,t);
  const row=await env.DB.prepare(`UPDATE event_continuous_dispatch SET state='finished',result=CASE WHEN json_valid(result) THEN json_set(result,'$.ack','verified_terminal_callback_recovered') ELSE 'verified_terminal_callback_recovered' END,updated_at=?
   WHERE dispatch_id=? AND workflow_run_id=? AND state=? AND updated_at=?
   AND dispatch_id IN (SELECT dispatch_id FROM (${completedDispatchCandidates})) RETURNING dispatch_id`).bind(t,d.dispatch_id,d.workflow_run_id,d.state,d.updated_at,t-180).first();
  return Boolean(row);
 }catch{return false;} // Read failures never grant permission, reset history or retry.
}
