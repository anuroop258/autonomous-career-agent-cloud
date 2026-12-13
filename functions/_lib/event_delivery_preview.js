import {configured as nativeConfigured} from './native_naukri.js';
import {providerIdentity} from './submission_contract.js';
// Dry-run-only exact vacancy delivery. Retry only a proven pre-launch CDP outage.
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const ports={naukri:9222,indeed:9222,linkedin:9232};
const now=()=>Math.floor(Date.now()/1000);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const equal=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;};
const text=(s,max=512)=>typeof s==='string'&&s.length>0&&s.length<=max&&s.trim()===s&&!/[\u0000-\u001f\u007f]/.test(s);
function validUrl(s,hosts){
 if(!text(s,8192)||/[^\x21-\x7e]|\\|%(?![\da-fA-F]{2})/.test(s))throw Error('unsafe URL');
 const u=new URL(s);const auth=s.match(/^https:\/\/([^/?#]+)\//);
 if(!auth||u.protocol!=='https:'||u.username||u.password||u.port||!hosts.has(u.hostname)||![u.hostname,u.hostname+':443'].includes(auth[1].toLowerCase()))throw Error('unapproved URL');
 return s;
}
export async function normalize(job,env){
 if(!job||typeof job!=='object'||job.schema_version!==1||!Object.hasOwn(ports,job.profile_platform)||job.source==='owner_url')throw Error('invalid schema, platform or reserved source');
 const hosts=new Set(String(env.EVENT_APPROVED_HOSTS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean));
 const keys=['source','event_id','job_key','title','company','first_seen_at','verified_at'];
 for(const k of keys)if(!text(job[k]))throw Error('invalid '+k);
 if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(job.verified_at)||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(job.first_seen_at))throw Error('timezone required');
 const v=Date.parse(job.verified_at),f=Date.parse(job.first_seen_at),t=Date.now();
 if(!Number.isFinite(v)||!Number.isFinite(f)||v<f||v>t+60000||v<t-15*60000)throw Error('stale or invalid verification');
 // Explicit trusted owner attestation; not a claim that this gateway fetched the vacancy.
 if(job.eligible!==true||job.verified!==true)throw Error('verification and eligibility required');
 const p={schema_version:1,source:job.source,event_id:job.event_id,job_key:job.job_key,title:job.title,company:job.company,job_url:validUrl(job.job_url,hosts),target_url:validUrl(job.target_url,hosts),profile_platform:job.profile_platform,first_seen_at:job.first_seen_at,verified_at:job.verified_at,mode:'dry_run'};
 if(['published_at','bounded_new_listing','active_listing'].includes(job.freshness_basis))p.freshness_basis=job.freshness_basis;
 return p;
}
async function body(request){const raw=await request.text();if(raw.length>24000)throw Error('request too large');return JSON.parse(raw);}
const humanChallenges=new Set(['CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED']);
const actionOutcomes=new Set(['QUESTION_UNRESOLVED','SECURITY_CHECK','CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','RECOVERY_TAB_LOST','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','MANUAL_DISCLOSURES','ATS_REVIEW_READY','ATS_REVIEW_REQUIRED','ATS_TAB_AMBIGUOUS']);
const knownBlocked=new Set(['CDP_UNAVAILABLE','CHECKPOINT_CONFIGURATION_ERROR','FORM_NOT_READY','TARGET_VACANCY_MISMATCH','JOB_EXPIRED','APPLY_BUTTON_NOT_FOUND','ACCESS_DENIED','FORM_ERROR','FAILED','RESUME_UPLOAD_FAILED','ALREADY_APPLIED','FILLED_BY_FALLBACK','FILLED_BY_GOOGLE_FORM','TIMEOUT','STALE_VERIFICATION','JOB_REVERIFICATION_FAILED','ATS_SCOPE_UNRESOLVED','ATS_SUBMISSION_DISABLED','ATS_NAVIGATION_AMBIGUOUS','RESUME_REQUIRED','RESUME_UPLOAD_UNVERIFIED','VALIDATION_ERROR','NAVIGATION_STALLED','SESSION_MISMATCH','EXTERNAL_AUTH_OR_REDIRECT','RUN_IN_PROGRESS','HISTORY_UNAVAILABLE','ATS_PREVIEW_DISABLED','RESUME_TAILORING_REQUIRED']);
// Canonical Ashby vacancy identity; other providers remain fenced until reviewed.
function ashbyPostingId(url){
 try{const u=new URL(url);if(u.protocol!=='https:'||u.hostname!=='jobs.ashbyhq.com'||u.username||u.password||u.port)return null;
 const m=u.pathname.match(/^\/[^/]+\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/application)?\/?$/i);return m?m[1].toLowerCase():null;}catch{return null;}
}
// Extract the UUID from a previously validated quarantine URL, not caller metadata.
const qUrl="json_extract(q.payload,'$.target_url')";
const qHostTail="substr("+qUrl+",instr("+qUrl+",'://')+3)";
const qTail="substr("+qHostTail+",instr("+qHostTail+",'/')+1)";
const qId="lower(substr("+qTail+",instr("+qTail+",'/')+1,36))";
const cleanUrlSql=value=>{const noHash="substr("+value+",1,instr("+value+"||'#','#')-1)";return "replace(rtrim(substr("+noHash+",1,instr("+noHash+"||'?','?')-1),'/'),'https://job-boards.greenhouse.io/','https://boards.greenhouse.io/')";};
const quarantineFence=(alias)=>{
 const target="lower(json_extract("+alias+".payload,'$.target_url'))",job="lower(json_extract("+alias+".payload,'$.job_url'))";
 const uuid="length("+qId+")=36 AND substr("+qId+",9,1)='-' AND (instr("+target+","+qId+")>0 OR instr("+job+","+qId+")>0)";
 return "NOT EXISTS(SELECT 1 FROM event_application_tasks q WHERE q.stop_requested=1 AND (q.state='UNKNOWN_OUTCOME' OR (q.state='BLOCKED' AND q.outcome='SUBMISSION_UNCERTAIN')) AND (q.job_key="+alias+".job_key OR ("+uuid+") OR "+cleanUrlSql(target)+"="+cleanUrlSql(qUrl)+" OR "+cleanUrlSql(job)+"="+cleanUrlSql(qUrl)+"))";
};

export async function handle({request,env},role){
 const secret=role==='owner'?env.EVENT_OWNER_KEY:env.EVENT_WORKER_KEY;
 if(!secret||secret.length<32||!env.DB)return json({error:'preview not configured'},503);
 if(!equal(secret,request.headers.get('X-Event-Key')||''))return json({error:'unauthorized'},401);
 if(env.EVENT_PREVIEW_ENABLED!=='1')return json({error:'preview disabled'},503);
 const db=env.DB;const stmt=(s,...p)=>db.prepare(s).bind(...p);
 if(request.method==='GET'&&role==='owner'){
  // No lease tokens or logs exposed. Exact URLs available only to authenticated owner.
  const control=await stmt("SELECT enabled,updated_at FROM event_automation_control WHERE singleton=1").first();
  const health=(await stmt('SELECT service,state,detail,updated_at FROM event_service_health').all()).results.map(r=>({...r,fresh:r.updated_at>now()-(r.service==='worker'?45:900)}));
  const continuous={enabled:control?.enabled===1,updated_at:control?.updated_at||0,mode:"dry_run",active_listing_supported:true,health,operational:control?.enabled===1&&['worker','discovery'].every(name=>health.some(r=>r.service===name&&r.fresh&&r.state==='READY'))};
  if(new URL(request.url).searchParams.get('control')==='1')return json({continuous});
  const rows=await stmt('SELECT task_id,job_key,payload,state,attempt,outcome,updated_at,retry_after,resume_url,origin,stop_requested,launch_started,lease_until FROM event_application_tasks ORDER BY updated_at DESC LIMIT 100').all();return json({tasks:rows.results,continuous});
 }
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 let b;try{b=await body(request)}catch{return json({error:'invalid body'},400)}
 if(b.action==='service_health'){
  const service=role==='worker'?'worker':'discovery';
  if(!['READY','DEGRADED','DISABLED','BUSY'].includes(b.state)||!text(b.detail,256))return json({error:'invalid health'},400);
  await stmt('INSERT INTO event_service_health VALUES(?,?,?,?) ON CONFLICT(service) DO UPDATE SET state=excluded.state,detail=excluded.detail,updated_at=excluded.updated_at',service,b.state,b.detail,now()).run();return json({ok:true});
 }
 if(role==='owner'&&b.action==='set_continuous'){
  if(typeof b.enabled!=='boolean')return json({error:'enabled must be boolean'},400);
  const t=now();
  await db.batch([
   stmt('UPDATE event_automation_control SET enabled=?,updated_at=? WHERE singleton=1',b.enabled?1:0,t),
   stmt("UPDATE event_application_tasks SET stop_requested=1,updated_at=? WHERE origin='continuous' AND state='CLAIMED' AND ?=0",t,b.enabled?1:0)
  ]);
  return json({enabled:b.enabled,mode:'dry_run'});
 }
 if(role==='owner'&&b.action==='receipt'){
  // Lookup does not refresh verification or authorize execution.
  const j=b.job||{};
  if(!['source','event_id','job_key','job_url','target_url','profile_platform'].every(k=>text(j[k],8192)))return json({error:'invalid receipt identity'},400);
  const row=await stmt("SELECT t.task_id,t.state,t.payload FROM event_application_receipts r JOIN event_application_tasks t ON t.job_key=r.job_key WHERE r.source=? AND r.event_id=?",j.source,j.event_id).first();
  if(!row)return json({task_id:null});
  const p=JSON.parse(row.payload);
  if(!['job_key','job_url','target_url','profile_platform'].every(k=>p[k]===j[k]))return json({error:'receipt identity conflict'},409);
  return json({task_id:row.task_id,state:row.state});
 }
 if(role==='owner'&&b.action==='enqueue'){
  const origin=b.origin===undefined?'manual':b.origin;
  if(!['manual','continuous'].includes(origin))return json({error:'invalid origin'},400);
  if(origin==='continuous'&&!(await stmt('SELECT enabled FROM event_automation_control WHERE singleton=1').first())?.enabled)return json({error:'continuous paused'},409);
  let p;try{p=await normalize(b.job,env)}catch(e){return json({error:e.message},400)}
  const quarantined=await stmt("SELECT job_key,payload FROM event_application_tasks WHERE stop_requested=1 AND (state='UNKNOWN_OUTCOME' OR (state='BLOCKED' AND outcome='SUBMISSION_UNCERTAIN'))").all();
  for(const q of quarantined.results){const old=JSON.parse(q.payload),identity=providerIdentity(old.target_url),id=ashbyPostingId(old.target_url)||(identity?.startsWith('lever:')?identity.split(':')[2]:null);
   if((providerIdentity(p.target_url)&&providerIdentity(p.target_url)===providerIdentity(old.target_url))||q.job_key===p.job_key||p.job_url===old.job_url||p.target_url===old.target_url||(id&&(p.job_url.toLowerCase().includes(id)||p.target_url.toLowerCase().includes(id))))return json({error:'Vacancy quarantined; no retry or duplicate execution'},409);}
  const payload=JSON.stringify(p),hash=await sha(payload),id=crypto.randomUUID(),t=now();
  // INSERT and receipt in one D1 transaction. Conditional receipt protects against
  // identity conflicts even when simultaneous requests race.
  await db.batch([
   stmt(`INSERT OR IGNORE INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin)
     SELECT ?,?,?,?,'QUEUED',?,?,? WHERE (?='manual' OR EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) AND NOT EXISTS(SELECT 1 FROM event_application_receipts WHERE source=? AND event_id=?) AND (?<>'active_listing' OR NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE (state IN ('QUEUED','CLAIMED') OR (state='UNKNOWN_OUTCOME' AND stop_requested=0))))`,id,p.job_key,payload,hash,t,t,origin,origin,p.source,p.event_id,p.freshness_basis||''),
   stmt(`INSERT OR IGNORE INTO event_application_receipts(source,event_id,job_key,payload_hash)
     SELECT ?,?,?,? FROM event_application_tasks WHERE (?='manual' OR EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) AND job_key=? AND json_extract(payload,'$.target_url')=? AND json_extract(payload,'$.job_url')=? AND json_extract(payload,'$.profile_platform')=?`,p.source,p.event_id,p.job_key,hash,origin,p.job_key,p.target_url,p.job_url,p.profile_platform)
  ]);
  const r=await stmt('SELECT r.payload_hash AS receipt_hash,t.task_id,t.state FROM event_application_receipts r JOIN event_application_tasks t ON t.job_key=r.job_key WHERE r.source=? AND r.event_id=?',p.source,p.event_id).first();
  if(!r||r.receipt_hash!==hash)return json({error:'event or target conflict'},409);
  return json({task_id:r.task_id,state:r.state},202);
 }
 if(role==='owner'&&b.action==='quarantine_uncertain'){
  // Preserve the task, original receipt and attempt history. This is NOT evidence of no submission.
  if(b.worker_terminated!==true||b.confirm_no_retry!==true||!Number.isInteger(b.expected_updated_at)||!text(b.task_id,100))return json({error:'Explicit terminated-worker evidence and no-retry confirmation required'},400);
  const t=now(),id=b.task_id;
  const old=await stmt("SELECT payload,updated_at,lease_until FROM event_application_tasks WHERE task_id=? AND state='UNKNOWN_OUTCOME' AND outcome IN ('UNKNOWN','LEASE_EXPIRED') AND launch_started=1",id).first();
  if(!old||old.updated_at!==b.expected_updated_at||!Number.isInteger(old.lease_until)||old.lease_until>t)return json({error:'Quarantine unavailable; task changed or worker lease still active'},409);
  const p=JSON.parse(old.payload);
  if(!ashbyPostingId(p.target_url)||ashbyPostingId(p.target_url)!==ashbyPostingId(p.job_url))return json({error:'Unsupported vacancy identity; global safety fence retained'},409);
  const r=await stmt("UPDATE event_application_tasks SET state='BLOCKED',outcome='SUBMISSION_UNCERTAIN',stop_requested=1,updated_at=? WHERE task_id=? AND state='UNKNOWN_OUTCOME' AND outcome IN ('UNKNOWN','LEASE_EXPIRED') AND launch_started=1 AND updated_at=? AND lease_until<=? AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED') RETURNING task_id,state,outcome",t,id,b.expected_updated_at,t).first();
  return json(r||{error:'Task changed or another worker is active'},r?200:409);
 }
 if(role==='owner'&&b.action==='confirm_human_resume'){
  if(b.confirm_no_submission!==true||b.verified!==true||!text(b.task_id,100)||typeof b.pause_reason!=='string'||!humanChallenges.has(b.pause_reason))return json({error:'Explicit human verification and no-submission confirmation required'},400);
  const t=now();
  const r=await stmt("UPDATE event_application_tasks SET outcome='HUMAN_RESUME_CONFIRMED',updated_at=? WHERE task_id=? AND state='CLAIMED' AND outcome=? AND launch_started=1 AND lease_until>? AND stop_requested=0 RETURNING state,outcome",t,b.task_id,'HUMAN_PAUSE:'+b.pause_reason,t).first();
  return json(r||{error:'Live manual session expired or already resumed'},r?200:409);
 }
 if(role==='owner'&&b.action==='cancel'){
  const r=await stmt("UPDATE event_application_tasks SET state=CASE WHEN state='QUEUED' THEN 'CANCELLED' ELSE state END,stop_requested=1,updated_at=? WHERE task_id=? AND state IN ('QUEUED','CLAIMED') RETURNING state",now(),String(b.task_id||'')).first();return json(r||{error:'not cancellable'},r?200:409);
 }
 if(role==='owner'&&b.action==='restart_after_manual'){
  // Does not claim the old live browser or CAPTCHA survived. Explicit restart only.
  if(b.restart_confirmed!==true || b.verified!==true)return json({error:'explicit restart and fresh vacancy verification required'},400);
  const id=String(b.task_id||'');
  const old=await stmt("SELECT payload,payload_hash FROM event_application_tasks WHERE task_id=? AND state='ACTION_REQUIRED' AND attempt<2",id).first();
  if(!old)return json({error:'restart unavailable'},409);
  let p;try{p=await normalize({...JSON.parse(old.payload),verified_at:b.verified_at,verified:true,eligible:true},env)}catch(e){return json({error:e.message},400)}
  const payload=JSON.stringify(p),hash=await sha(payload);
  const r=await stmt("UPDATE event_application_tasks SET state='QUEUED',origin='manual',payload=?,payload_hash=?,lease=NULL,lease_until=NULL,outcome=NULL,stop_requested=0,retry_after=0,launch_started=0,resume_lease=NULL,resume_url=NULL,updated_at=? WHERE task_id=? AND state='ACTION_REQUIRED' AND attempt<2 AND payload_hash=? RETURNING state",payload,hash,now(),id,old.payload_hash).first();return json(r||{error:'restart unavailable'},r?200:409);
 }
 if(role==='owner'&&b.action==='restart_reconciled'){
  if(b.reconciled!==true||b.verified!==true||b.restart_confirmed!==true)return json({error:'explicit reconciliation and fresh vacancy verification required'},400);
  const id=String(b.task_id||'');const old=await stmt("SELECT payload,payload_hash FROM event_application_tasks WHERE task_id=? AND state IN ('ACTION_REQUIRED','UNKNOWN_OUTCOME','BLOCKED') AND attempt<3 AND stop_requested=0 AND coalesce(outcome,'') NOT IN ('UNEXPECTED_SUBMISSION','SUBMITTED','ALREADY_APPLIED','SUBMISSION_UNCERTAIN','DUPLICATE_BLOCKED')",id).first();
  if(!old)return json({error:'restart unavailable'},409);
  let p;try{p=await normalize({...JSON.parse(old.payload),verified_at:b.verified_at,verified:true,eligible:true},env)}catch(e){return json({error:e.message},400)}
  const payload=JSON.stringify(p),hash=await sha(payload);
  const r=await stmt("UPDATE event_application_tasks SET state='QUEUED',origin='manual',payload=?,payload_hash=?,lease=NULL,lease_until=NULL,outcome=NULL,retry_after=0,launch_started=0,resume_lease=NULL,resume_url=NULL,updated_at=? WHERE task_id=? AND state IN ('ACTION_REQUIRED','UNKNOWN_OUTCOME','BLOCKED') AND attempt<3 AND stop_requested=0 AND payload_hash=? AND coalesce(outcome,'') NOT IN ('UNEXPECTED_SUBMISSION','SUBMITTED','ALREADY_APPLIED','SUBMISSION_UNCERTAIN','DUPLICATE_BLOCKED') RETURNING state",payload,hash,now(),id,old.payload_hash).first();return json(r||{error:'restart unavailable'},r?200:409);
 }
 if(role==='owner'&&b.action==='resume_checkpoint'){
  // This is owner-attested dry-run continuation, not a claim of successful CAPTCHA resolution.
  if(b.reconciled!==true||b.verified!==true||b.resume_confirmed!==true)return json({error:'explicit vacancy verification and outcome reconciliation required'},400);
  const id=String(b.task_id||'');const t=now();
  const old=await stmt("SELECT payload,payload_hash,lease,attempt FROM event_application_tasks WHERE task_id=? AND state IN ('ACTION_REQUIRED','UNKNOWN_OUTCOME','BLOCKED') AND attempt<3 AND launch_started=1 AND stop_requested=0 AND coalesce(outcome,'') NOT IN ('UNEXPECTED_SUBMISSION','SUBMITTED','ALREADY_APPLIED','SUBMISSION_UNCERTAIN','DUPLICATE_BLOCKED')",id).first();
  if(!old||!old.lease)return json({error:'checkpoint resume unavailable'},409);
  let target;try{const hosts=new Set(String(env.EVENT_APPROVED_HOSTS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean));target=validUrl(b.resume_url,hosts);await normalize({...JSON.parse(old.payload),verified_at:b.verified_at,verified:true,eligible:true},env)}catch(e){return json({error:e.message},400)}
  // Refresh verification without changing either of the original job URLs.
  const p={...JSON.parse(old.payload),verified_at:b.verified_at};const payload=JSON.stringify(p),hash=await sha(payload);
  const r=await stmt("UPDATE event_application_tasks SET state='QUEUED',origin='manual',resume_lease=lease,resume_url=?,payload=?,payload_hash=?,lease=NULL,lease_until=NULL,outcome=NULL,retry_after=0,launch_started=0,updated_at=? WHERE task_id=? AND state IN ('ACTION_REQUIRED','UNKNOWN_OUTCOME','BLOCKED') AND lease=? AND payload_hash=? AND stop_requested=0 AND coalesce(outcome,'') NOT IN ('UNEXPECTED_SUBMISSION','SUBMITTED','ALREADY_APPLIED','SUBMISSION_UNCERTAIN','DUPLICATE_BLOCKED') RETURNING state",target,payload,hash,t,id,old.lease,old.payload_hash).first();
  return json(r||{error:'checkpoint resume unavailable'},r?200:409);
 }
 if(role==='worker'&&b.action==='claim'){
  if(b.origin!==undefined&&!['continuous','manual'].includes(b.origin))return json({error:'invalid claim origin'},400);
  if(b.origin==='manual'&&(env.EVENT_OWNER_URL_BATCH_ENABLED!=='1'||typeof b.task_id!=='string'||!/^[a-f0-9-]{36}$/.test(b.task_id)))return json({error:'invalid owner batch claim'},400);
  if(b.origin!=='manual'&&b.task_id!==undefined)return json({error:'unexpected task scope'},400);
  const originFence=b.origin==='manual'?" AND t.origin='manual' AND ((json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_authorized_fill')=1) OR (json_extract(t.payload,'$.parked_resume')=1 AND t.resume_lease IS NOT NULL)) AND t.task_id=? AND EXISTS(SELECT 1 FROM event_continuous_dispatch d WHERE d.scope='manual' AND d.task_id=t.task_id AND d.state='invoking') ":b.origin==='continuous'?" AND t.origin='continuous' ":" AND COALESCE(json_extract(t.payload,'$.source'),'')<>'owner_url' ";
  if(!text(b.worker,128))return json({error:'invalid worker'},400);
  const t=now(),lease=crypto.randomUUID();
  // Expired workers are never automatically retried, even in preview.
  await stmt("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='LEASE_EXPIRED',updated_at=? WHERE state='CLAIMED' AND lease_until<=?",t,t).run();
  const r=await stmt(`UPDATE event_application_tasks SET state='CLAIMED',lease=?,lease_until=?,attempt=attempt+1,launch_started=0,last_verified_at=NULL,updated_at=? WHERE task_id=(SELECT t.task_id FROM event_application_tasks t WHERE t.state='QUEUED' AND t.stop_requested=0 AND t.retry_after<=? ${originFence} AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND t.resume_lease IS NULL) OR ${quarantineFence('t')}) AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND t.resume_lease IS NULL) OR NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0)) AND (origin='manual' OR EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) ORDER BY CASE origin WHEN 'manual' THEN 0 ELSE 1 END,created_at,task_id LIMIT 1) AND state='QUEUED' ${nativeConfigured(env)?"AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))":""} AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED') RETURNING task_id,payload,payload_hash,lease,lease_until,resume_lease,resume_url,origin`,lease,t+300,t,t,...(b.origin==='manual'?[b.task_id]:[])).first();if(r?.origin==='continuous'){
   const ledger=await stmt("SELECT name FROM sqlite_master WHERE type='table' AND name='event_continuous_dispatch'").first();
   if(ledger)await stmt("UPDATE event_continuous_dispatch SET task_id=? WHERE scope='continuous' AND state='invoking' AND task_id IS NULL AND EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id=? AND lease=? AND state='CLAIMED')",r.task_id,r.task_id,lease).run();
  }
  return json({task:r||null});
 }
 if(role==='worker'&&['heartbeat','begin','defer_prelaunch','finish','reverify','pause_human','begin_human_resume'].includes(b.action)){
  const id=String(b.task_id||''),lease=String(b.lease||''),t=now();
  if(b.action==='heartbeat'){
   const r=await stmt("UPDATE event_application_tasks SET lease_until=?,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? RETURNING stop_requested,outcome",t+300,t,id,lease,t).first();return json(r||{error:'lease lost'},r?200:409);
  }
  if(b.action==='pause_human'){
   if(!humanChallenges.has(b.outcome))return json({error:'Not a supported human challenge'},400);
   if(b.post_click===true){
    if(!['CAPTCHA_REQUIRED','OTP_REQUIRED'].includes(b.outcome))return json({error:'Unsupported post-click challenge'},400);
    const row=await stmt(`UPDATE event_application_tasks SET outcome=?,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND launch_started=1 AND stop_requested=0
     AND (outcome IS NULL OR outcome NOT LIKE 'HUMAN_%' OR outcome='HUMAN_RESUMING')
     AND EXISTS(SELECT 1 FROM event_submission_intents i WHERE i.task_id=event_application_tasks.task_id AND i.lease=event_application_tasks.lease AND i.attempt=event_application_tasks.attempt AND i.state='RESERVED' AND i.armed_at IS NOT NULL)
     RETURNING state,outcome`,'HUMAN_PAUSE:'+b.outcome,t,id,lease,t).first();
    return json(row||{error:'Active armed submission lease required'},row?200:409);
   }
   const r=await stmt("UPDATE event_application_tasks SET outcome=?,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND launch_started=1 AND stop_requested=0 AND (outcome IS NULL OR outcome NOT LIKE 'HUMAN_%') RETURNING state,outcome",'HUMAN_PAUSE:'+b.outcome,t,id,lease,t).first();
   return json(r||{error:'Human pause unavailable'},r?200:409);
  }
  if(b.action==='begin_human_resume'){
   const r=await stmt("UPDATE event_application_tasks SET outcome='HUMAN_RESUMING',updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND launch_started=1 AND stop_requested=0 AND outcome='HUMAN_RESUME_CONFIRMED' RETURNING launch_started,outcome",t,id,lease,t).first();
   return json(r||{error:'Human resume not authorized'},r?200:409);
  }
  if(b.action==='reverify'){
   const stamp=Date.parse(b.verified_at)/1000;
   if(!Number.isFinite(stamp)||stamp<t-60||stamp>t+5)return json({error:'invalid fresh verification'},400);
   const r=await stmt("UPDATE event_application_tasks SET last_verified_at=?,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND (origin='continuous' OR (origin='manual' AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL AND json_extract(payload,'$.owner_authorized_fill')=1)) AND ?=1)) AND lease_until>? AND launch_started=0 AND stop_requested=0 RETURNING last_verified_at",Math.floor(stamp),t,id,lease,env.EVENT_OWNER_URL_BATCH_ENABLED==='1'?1:0,t).first();return json(r||{error:'verification not authorized'},r?200:409);
  }
  if(b.action==='begin'){
   // Commit before spawning the browser CLI. Lost begin acknowledgement is uncertain.
   const r=await stmt("UPDATE event_application_tasks SET launch_started=1,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND launch_started=0 AND stop_requested=0 AND ((origin='manual' AND COALESCE(json_extract(payload,'$.source'),'')<>'owner_url' AND COALESCE(json_extract(payload,'$.parked_resume'),0)<>1) OR (origin='manual' AND ((json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1) OR (json_extract(payload,'$.parked_resume')=1 AND resume_lease IS NOT NULL)) AND ?=1 AND last_verified_at>=?) OR (origin='continuous' AND last_verified_at>=? AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1))) RETURNING launch_started",t,id,lease,t,env.EVENT_OWNER_URL_BATCH_ENABLED==='1'?1:0,t-900,t-900).first();return json(r||{error:'launch not authorized'},r?200:409);
  }
  if(b.action==='defer_prelaunch'){
   if(!['CDP_UNAVAILABLE','SOURCE_UNAVAILABLE'].includes(b.outcome))return json({error:'not a prelaunch retry reason'},400);
   const r=await stmt(`UPDATE event_application_tasks SET state=CASE WHEN stop_requested=1 THEN 'CANCELLED' WHEN attempt>=3 OR (origin='manual' AND unixepoch(json_extract(payload,'$.verified_at'))+900<=?+120) THEN 'BLOCKED' ELSE 'QUEUED' END,
    retry_after=?+CASE WHEN attempt=1 THEN 30 ELSE 120 END,outcome=?,lease=NULL,lease_until=NULL,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND launch_started=0 RETURNING state,retry_after`,t,t,b.outcome,t,id,lease,t).first();return json(r||{error:'retry not authorized'},r?200:409);
  }
  let o=String(b.outcome||'UNKNOWN').slice(0,80);
  // Read the authoritative intent even if policy was disabled after the click.
  const hasLedger=await stmt("SELECT name FROM sqlite_master WHERE type='table' AND name='event_submission_intents'").first();
  const intent=hasLedger?await stmt("SELECT state FROM event_submission_intents WHERE task_id=?",id).first():null;
  if(intent?.state==='CONFIRMED')o='SUBMITTED';
  else if(intent||o==='SUBMITTED')o='SUBMISSION_UNCERTAIN';
  const state=o==='SUBMITTED'?'BLOCKED':o==='READY_TO_SUBMIT'?'DRY_RUN_READY':actionOutcomes.has(o)?'ACTION_REQUIRED':knownBlocked.has(o)?'BLOCKED':o==='CANCELLED'?'CANCELLED':'UNKNOWN_OUTCOME';
  const r=await stmt("UPDATE event_application_tasks SET state=?,outcome=?,updated_at=? WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND (launch_started=1 OR ? IN ('CANCELLED','STALE_VERIFICATION','RECOVERY_TAB_LOST','WORKER_ERROR','CHECKPOINT_CONFIGURATION_ERROR','JOB_REVERIFICATION_FAILED','ALREADY_APPLIED')) RETURNING state",state,o,t,id,lease,t,o).first();return json(r?{state:r.state,outcome:o}:{error:'lease lost'},r?200:409);
 }
 return json({error:'unsupported action'},400);
}
