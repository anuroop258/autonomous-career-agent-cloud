// Opt-in extension to the existing D1 event ledger, never a browser executor.
import {providerIdentity,validateReadiness,validateEvidence} from '../_lib/submission_contract.js';
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||!a||typeof b!=='string')return false;let n=a.length^b.length;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return n===0;};
const now=()=>Math.floor(Date.now()/1000);
export async function onRequestPost({request,env}){
 if(!env.DB||env.EVENT_PREVIEW_ENABLED!=='1')return reply({detail:'Event ledger unavailable'},503);
 let b;try{const raw=await request.text();if(raw.length>12000)return reply({detail:'Too large'},413);b=JSON.parse(raw);}catch{return reply({detail:'Invalid request'},400);}
 if(!b||typeof b!=='object')return reply({detail:'Invalid request'},400);
 const db=env.DB,t=now();
 try{
  if(b.action==='set_policy'){
   if(!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
   if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({detail:'Incorrect origin'},403);
   if(typeof b.enabled!=='boolean'||!Number.isInteger(b.daily_cap)||b.daily_cap<1||b.daily_cap>5||b.confirm!==true)return reply({detail:'Explicit owner authorization and bounded cap required'},400);
   if(b.enabled&&(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1'))return reply({detail:'Submission implementation not enabled or other lane enabled'},409);
   await db.prepare('UPDATE event_submission_policy SET enabled=?,daily_cap=?,updated_at=? WHERE singleton=1').bind(Number(b.enabled),b.daily_cap,t).run();
   return reply({enabled:b.enabled,daily_cap:b.daily_cap});
  }
  if(String(env.EVENT_WORKER_KEY||'').length<32||!equal(env.EVENT_WORKER_KEY,request.headers.get('X-Event-Key')||''))return reply({detail:'Unauthorized'},401);
  if(b.action==='reserve'){
   if(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Automatic submission disabled'},409);
   if(!validateReadiness(b))return reply({detail:'Exact verified final form required'},400);
   const task=await db.prepare("SELECT job_key,payload,attempt FROM event_application_tasks WHERE task_id=? AND lease=? AND state='CLAIMED' AND lease_until>? AND stop_requested=0 AND launch_started=1").bind(b.task_id,b.lease,t).first();
   if(!task)return reply({detail:'Lease unavailable'},409);
   const payload=JSON.parse(task.payload);
   if(payload.source==='owner_url')return reply({detail:'Owner-selected URL requires independently verified eligibility before submission'},409);
   const identity=providerIdentity(JSON.parse(task.payload).target_url);
   if(!identity||identity!==providerIdentity(b.observed_url))return reply({detail:'Exact vacancy identity mismatch'},409);
   const permit=crypto.randomUUID();
   const row=await db.prepare(`INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at)
    SELECT t.task_id,t.job_key,?,t.attempt,t.lease,?,?,'RESERVED',? FROM event_application_tasks t,event_submission_policy p
    WHERE t.task_id=? AND t.lease=? AND t.attempt=? AND t.state='CLAIMED' AND t.lease_until>? AND t.stop_requested=0 AND t.launch_started=1
      AND (t.outcome IS NULL OR t.outcome='HUMAN_RESUMING') AND p.singleton=1 AND p.enabled=1
      AND t.origin='continuous' AND t.last_verified_at>=? AND EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=1)
      AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME')
      AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
      AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE state IN ('RESERVED','UNCERTAIN'))
      AND (SELECT COUNT(*) FROM event_submission_intents WHERE created_at>?)<p.daily_cap
    ON CONFLICT DO NOTHING RETURNING permit`).bind(identity,permit,t,t,b.task_id,b.lease,task.attempt,t,t-900,t-86400).first();
   // Never return an existing permit: a lost acknowledgement must not cause a click.
   return row?reply({permit:row.permit}):reply({detail:'Submission not authorized; no click'},409);
  }
  if(b.action==='finish'){
   if(!validateEvidence(b)&&!(b.uncertain===true&&typeof b.task_id==='string'&&typeof b.lease==='string'&&typeof b.permit==='string'))return reply({detail:'Evidence required'},400);
   const i=await db.prepare('SELECT posting_identity FROM event_submission_intents WHERE task_id=? AND lease=? AND permit=? AND state=\'RESERVED\'').bind(b.task_id,b.lease,b.permit).first();
   if(!i)return reply({detail:'Reservation unavailable'},409);
   // Confirmation pages may have different URLs; adapter must attest the bound vacancy
   // identity in observed_url, not a generic thank-you page.
   const confirmed=b.uncertain!==true&&providerIdentity(b.observed_url)===i.posting_identity;
   const row=await db.prepare("UPDATE event_submission_intents SET state=?,confirmation_kind=?,evidence_sha256=?,updated_at=? WHERE task_id=? AND lease=? AND permit=? AND state='RESERVED' RETURNING state").bind(confirmed?'CONFIRMED':'UNCERTAIN',confirmed?b.confirmation_kind:null,confirmed?b.evidence_sha256:null,t,b.task_id,b.lease,b.permit).first();
   return row?reply({state:row.state}):reply({detail:'Reservation unavailable'},409);
  }
  return reply({detail:'Unsupported action'},400);
 }catch{return reply({detail:'Submission ledger unavailable; do not click or retry'},503);}
}
