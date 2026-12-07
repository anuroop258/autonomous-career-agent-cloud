// Runner-authenticated, metadata-only heartbeat for an existing original browser.
// Never grants a lease, reopens a vacancy, submits or writes browser state.
const reply=(d,s=200)=>Response.json(d,{status:s,headers:{'Cache-Control':'no-store, private'}});
const reasons=new Set(['CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED','ATS_REVIEW_READY','READY_TO_SUBMIT','SUBMISSION_UNCERTAIN','BROWSER_RECOVERY_REQUIRED']);
const schema="CREATE TABLE IF NOT EXISTS retained_browser_health (task_id TEXT PRIMARY KEY, reason TEXT NOT NULL, verified INTEGER NOT NULL CHECK(verified IN (0,1)), last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL)";
function equal(a,b){if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;}
export async function onRequestPost({request,env}){
 if(!env.DB||String(env.RAILWAY_RUNNER_API_KEY||'').length<32||!equal('Bearer '+(env.RAILWAY_RUNNER_API_KEY||''),request.headers.get('Authorization')||''))return reply({detail:'Unauthorized'},401);
 let b;try{const raw=await request.text();if(raw.length>512)throw Error();b=JSON.parse(raw);}catch{return reply({detail:'Invalid heartbeat'},400);}
 if(!b||typeof b!=='object'||Object.keys(b).length!==4||typeof b.task_id!=='string'||!/^[a-f0-9-]{36}$/.test(b.task_id)||!reasons.has(b.reason)||typeof b.verified!=='boolean'||!Number.isInteger(b.remaining)||b.remaining<1||b.remaining>28800)return reply({detail:'Invalid heartbeat'},400);
 try{
  const db=env.DB,t=Math.floor(Date.now()/1000);
  await db.prepare(schema).run();
  const row=await db.prepare(`INSERT INTO retained_browser_health(task_id,reason,verified,last_seen,expires_at)
  SELECT task_id,?,?,?,? FROM event_application_tasks WHERE task_id=? AND (
    (outcome='SUBMISSION_UNCERTAIN' AND state IN ('UNKNOWN_OUTCOME','BLOCKED') AND ?='SUBMISSION_UNCERTAIN')
    OR (?='BROWSER_RECOVERY_REQUIRED' AND launch_started=1 AND (state IN ('ACTION_REQUIRED','DRY_RUN_READY','BLOCKED','UNKNOWN_OUTCOME','CANCELLED') OR (state='CLAIMED' AND lease_until<=?)) AND coalesce(outcome,'') NOT IN ('SUBMITTED','ALREADY_APPLIED'))
    OR (stop_requested=0 AND (
      ((state='ACTION_REQUIRED' OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT')) AND outcome=?)
      OR (state='QUEUED' AND json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)
    ))
  )
  ON CONFLICT(task_id) DO UPDATE SET reason=excluded.reason,verified=excluded.verified,last_seen=excluded.last_seen,expires_at=excluded.expires_at RETURNING task_id`).bind(b.reason,Number(b.verified),t,t+b.remaining,b.task_id,b.reason,b.reason,t,b.reason).first();
  return row?reply({ok:true}):reply({detail:'No matching parked task'},409);
 }catch{return reply({detail:'Heartbeat unavailable'},503);}
}
export async function readRetainedHealth(db,t=Math.floor(Date.now()/1000)){
 try{
  const r=await db.prepare("SELECT task_id,reason,verified,last_seen,expires_at FROM retained_browser_health WHERE EXISTS(SELECT 1 FROM event_application_tasks t WHERE t.task_id=retained_browser_health.task_id AND ((retained_browser_health.reason='BROWSER_RECOVERY_REQUIRED' AND t.launch_started=1 AND (t.state IN ('ACTION_REQUIRED','DRY_RUN_READY','BLOCKED','UNKNOWN_OUTCOME','CANCELLED') OR (t.state='CLAIMED' AND t.lease_until<=strftime('%s','now'))) AND coalesce(t.outcome,'') NOT IN ('SUBMITTED','ALREADY_APPLIED')) OR (t.outcome=retained_browser_health.reason AND ((t.outcome='SUBMISSION_UNCERTAIN' AND t.state IN ('UNKNOWN_OUTCOME','BLOCKED')) OR (t.stop_requested=0 AND (t.state='ACTION_REQUIRED' OR (t.state='DRY_RUN_READY' AND t.outcome='READY_TO_SUBMIT')))))))").all();
  if(!r.success||!Array.isArray(r.results))return {};
  return Object.fromEntries(r.results.map(x=>[x.task_id,{reason:x.reason,available:x.verified===1&&x.last_seen>=t-180&&x.expires_at>t,last_seen:x.last_seen,expires_at:x.expires_at}]));
 }catch{return {};}
}
