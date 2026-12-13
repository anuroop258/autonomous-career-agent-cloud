// Opt-in extension to the existing D1 event ledger, never a browser executor.
import {providerIdentity,validateReadiness,validateEvidence} from '../_lib/submission_contract.js';
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||!a||typeof b!=='string')return false;let n=a.length^b.length;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return n===0;};
const now=()=>Math.floor(Date.now()/1000);
const freshOwner=(task,p)=>task.origin==='manual'&&p.source==='owner_url'&&p.owner_fresh_attempt===true&&p.owner_authorized_fill===true&&p.owner_authorized_submit===true&&!p.parked_resume;
const manualIdentity=(identity,task)=>identity+'#manual:'+task;
const matchesReceipt=(stored,identity,task)=>Boolean(identity)&&(stored===identity||stored===manualIdentity(identity,task));

export async function onRequestPost({request,env}){
 if(!env.DB||env.EVENT_PREVIEW_ENABLED!=='1')return reply({detail:'Event ledger unavailable'},503);
 let b;try{const raw=await request.text();if(raw.length>12000)return reply({detail:'Too large'},413);b=JSON.parse(raw);}catch{return reply({detail:'Invalid request'},400);}
 if(!b||typeof b!=='object')return reply({detail:'Invalid request'},400);
 const db=env.DB,t=now();
 try{
  if(b.action==='set_policy'){
   if(!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
   if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({detail:'Incorrect origin'},403);
   if(typeof b.enabled!=='boolean'||!Number.isInteger(b.daily_cap)||b.daily_cap<1||b.daily_cap>100||b.confirm!==true)return reply({detail:'Explicit owner authorization and bounded cap required'},400);
   if(b.enabled&&(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1'))return reply({detail:'Submission implementation not enabled or other lane enabled'},409);
   await db.prepare('UPDATE event_submission_policy SET enabled=?,daily_cap=?,updated_at=? WHERE singleton=1').bind(Number(b.enabled),b.daily_cap,t).run();
   return reply({enabled:b.enabled,daily_cap:b.daily_cap});
  }
  if(String(env.EVENT_WORKER_KEY||'').length<32||!equal(env.EVENT_WORKER_KEY,request.headers.get('X-Event-Key')||''))return reply({detail:'Unauthorized'},401);
  if(b.action==='reserve'){
   if(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Automatic submission disabled'},409);
   if(!validateReadiness(b))return reply({detail:'Exact verified final form required'},400);
   const task=await db.prepare("SELECT job_key,payload,attempt,origin FROM event_application_tasks WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND stop_requested=0 AND launch_started=1").bind(b.task_id,b.lease,t).first();
   if(!task)return reply({detail:'Lease unavailable'},409);
   const payload=JSON.parse(task.payload);
   if(task.origin==='manual'&&(env.EVENT_OWNER_URL_BATCH_ENABLED!=='1'||(payload.source!=='owner_url'&&payload.parked_resume!==true)||payload.owner_authorized_submit!==true))return reply({detail:'Explicit owner URL submission authorization required'},409);
   const identity=providerIdentity(JSON.parse(task.payload).target_url);
   if(!identity||identity!==providerIdentity(b.observed_url))return reply({detail:'Exact vacancy identity mismatch'},409);
   const fresh=freshOwner(task,payload);
   if(!fresh){
    const prior=await db.prepare("SELECT url FROM applications WHERE upper(trim(status)) IN ('APPLIED','SUBMITTED','CONFIRMED','ALREADY_APPLIED','EXTERNAL_SUBMITTED') LIMIT 10001").all();
    if(!prior.success||prior.results.length>10000||prior.results.some(x=>providerIdentity(x.url)===identity||x.url===payload.target_url||x.url===payload.job_url))return reply({detail:'Existing application or history unavailable'},409);
   }
   const scopedIdentity=fresh?manualIdentity(identity,b.task_id):identity;
   const permit=crypto.randomUUID();
   const row=await db.prepare(`INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at)
    SELECT t.task_id,t.job_key,?,t.attempt,t.lease,?,?,'RESERVED',? FROM event_application_tasks t,event_submission_policy p
    WHERE t.task_id=? AND t.lease=? AND t.attempt=? AND t.state='CLAIMED' AND t.lease_until>? AND t.stop_requested=0 AND t.launch_started=1
      AND (t.outcome IS NULL OR t.outcome='HUMAN_RESUMING') AND p.singleton=1 AND p.enabled=1
      AND t.last_verified_at>=? AND ((t.origin='continuous' AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) OR (t.origin='manual' AND ((json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_authorized_fill')=1) OR (json_extract(t.payload,'$.parked_resume')=1 AND t.resume_lease IS NOT NULL)) AND json_extract(t.payload,'$.owner_authorized_submit')=1))
      AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND json_extract(t.payload,'$.owner_authorized_submit')=1 AND coalesce(json_extract(t.payload,'$.parked_resume'),0)<>1) OR NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0))
      AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
      AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND json_extract(t.payload,'$.owner_authorized_submit')=1 AND coalesce(json_extract(t.payload,'$.parked_resume'),0)<>1) OR NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE state='RESERVED'))
      AND ((t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND json_extract(t.payload,'$.owner_authorized_submit')=1 AND coalesce(json_extract(t.payload,'$.parked_resume'),0)<>1) OR NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE posting_identity=? OR substr(posting_identity,1,length(?)+8)=?||'#manual:'))
      AND (SELECT COUNT(*) FROM event_submission_intents WHERE created_at>?)<p.daily_cap
    ON CONFLICT DO NOTHING RETURNING permit`).bind(scopedIdentity,permit,t,t,b.task_id,b.lease,task.attempt,t,t-900,identity,identity,identity,t-86400).first();
   // Never return an existing permit: a lost acknowledgement must not cause a click.
   return row?reply({permit:row.permit}):reply({detail:'Submission not authorized; no click'},409);
  }
  if(b.action==='authorize_click'){
   if(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Submission disabled'},409);
   if(!['task_id','lease','permit'].every(k=>typeof b[k]==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(b[k])))return reply({detail:'Invalid permit'},400);
   const claimed=await db.prepare("SELECT origin,payload FROM event_application_tasks WHERE task_id=? AND lease=? AND state='CLAIMED'").bind(b.task_id,b.lease).first();
   if(!claimed)return reply({detail:'Claim unavailable'},409);
   if(claimed.origin==='manual'&&(env.EVENT_OWNER_URL_BATCH_ENABLED!=='1'||JSON.parse(claimed.payload).owner_authorized_submit!==true))return reply({detail:'Owner URL submission disabled'},409);
   const armed=await db.prepare(`UPDATE event_submission_intents SET armed_at=?,updated_at=?
    WHERE task_id=? AND lease=? AND permit=? AND state='RESERVED' AND armed_at IS NULL
    AND EXISTS(SELECT 1 FROM event_application_tasks t WHERE t.task_id=event_submission_intents.task_id AND t.lease=event_submission_intents.lease
      AND t.attempt=event_submission_intents.attempt AND t.state='CLAIMED' AND t.lease_until>? AND t.launch_started=1 AND t.stop_requested=0
      AND t.last_verified_at>=? AND (t.outcome IS NULL OR t.outcome='HUMAN_RESUMING')
      AND ((t.origin='continuous' AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)) OR (t.origin='manual' AND ((json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_authorized_fill')=1) OR (json_extract(t.payload,'$.parked_resume')=1 AND t.resume_lease IS NOT NULL)) AND json_extract(t.payload,'$.owner_authorized_submit')=1)))
    AND EXISTS(SELECT 1 FROM event_submission_policy WHERE singleton=1 AND enabled=1)
    AND (EXISTS(SELECT 1 FROM event_application_tasks t WHERE t.task_id=event_submission_intents.task_id AND (t.origin='manual' AND json_extract(t.payload,'$.source')='owner_url' AND json_extract(t.payload,'$.owner_fresh_attempt')=1 AND json_extract(t.payload,'$.owner_authorized_fill')=1 AND json_extract(t.payload,'$.owner_authorized_submit')=1 AND coalesce(json_extract(t.payload,'$.parked_resume'),0)<>1)) OR NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0))
    AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
    RETURNING armed_at`).bind(t,t,b.task_id,b.lease,b.permit,t,t-900).first();
   return armed?reply({authorized:true}):reply({detail:'Permit not armed; no click'},409);
  }
  if(b.action==='finish'){
   if(!validateEvidence(b)&&!(b.uncertain===true&&typeof b.task_id==='string'&&typeof b.lease==='string'&&typeof b.permit==='string'))return reply({detail:'Evidence required'},400);
   const i=await db.prepare('SELECT posting_identity,armed_at FROM event_submission_intents WHERE task_id=? AND lease=? AND permit=? AND state=\'RESERVED\'').bind(b.task_id,b.lease,b.permit).first();
   // An acknowledged write may outlive its HTTP response. Match all evidence
   // and the original permit before returning an existing acknowledgement.
   async function replay(){
    if(b.uncertain===true)return reply({detail:'Reservation unavailable'},409);
    const prior=await db.prepare("SELECT state FROM event_submission_intents WHERE task_id=? AND lease=? AND permit=? AND state='CONFIRMED' AND posting_identity IN (?,?) AND confirmation_kind=? AND evidence_sha256=?").bind(b.task_id,b.lease,b.permit,providerIdentity(b.observed_url),manualIdentity(providerIdentity(b.observed_url),b.task_id),b.confirmation_kind,b.evidence_sha256).first();
    return prior?reply({state:prior.state}):reply({detail:'Reservation unavailable'},409);
   }
   if(!i)return replay();
   // Confirmation pages may have different URLs; adapter must attest the bound vacancy
   // identity in observed_url, not a generic thank-you page.
   const confirmed=b.uncertain!==true&&Number.isInteger(i.armed_at)&&matchesReceipt(i.posting_identity,providerIdentity(b.observed_url),b.task_id);
   const row=await db.prepare("UPDATE event_submission_intents SET state=?,confirmation_kind=?,evidence_sha256=?,updated_at=? WHERE task_id=? AND lease=? AND permit=? AND state='RESERVED' RETURNING state").bind(confirmed?'CONFIRMED':'UNCERTAIN',confirmed?b.confirmation_kind:null,confirmed?b.evidence_sha256:null,t,b.task_id,b.lease,b.permit).first();
   return row?reply({state:row.state}):replay();
  }
  return reply({detail:'Unsupported action'},400);
 }catch{return reply({detail:'Submission ledger unavailable; do not click or retry'},503);}
}
