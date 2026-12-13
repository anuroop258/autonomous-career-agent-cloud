// Explicit owner-selected URLs enter the existing task/receipt ledger.
// Unlike discovery, owner-selected links do not pretend to have matched a job feed.
import {manualJobIdentity,normalizeManualTarget,matchesQuarantinedPosting} from './manual_job_identity.js';
import {providerIdentity} from './submission_contract.js';
const reserved=new Set(['local','localhost','internal','lan','home','onion','invalid','test','example','arpa','localdomain']);
const hostPattern=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const nativeHosts=['linkedin.com','naukri.com','indeed.com','shine.com','timesjobs.com','glassdoor.com'];
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private'}});
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
export const batchEnabled=env=>env.EVENT_OWNER_URL_BATCH_ENABLED==='1';
export function publicUrl(value){
 if(typeof value!=='string'||!value||value.length>2048||/[^\x21-\x7e]|\\|%(?![\da-fA-F]{2})/.test(value))throw Error('Invalid exact HTTPS vacancy URL');
 const m=value.match(/^https:\/\/([A-Za-z0-9.-]+)(?::443)?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/);
 if(!m)throw Error('Public HTTPS hostname required');
 const host=m[1].toLowerCase();
 if(!hostPattern.test(host)||reserved.has(host.split('.').at(-1)))throw Error('Public HTTPS hostname required');
 if((m[2]||'/').split('/').some(s=>/^(?:\.|%2e){1,2}$/i.test(s)))throw Error('Unsafe path');
 if(nativeHosts.some(h=>host===h||host.endsWith('.'+h)))throw Error('Use the existing native portal control for native job links');
 // Preserve query and fragment; only canonicalize host and default HTTPS port.
 return 'https://'+host+(m[2]||'/')+(m[3]||'')+(m[4]||'');
}
function identity(url){
 const n=normalizeManualTarget(url);
 return n?manualJobIdentity(n):null;
}
export function samePosting(a,b){
 if(typeof a!=='string'||typeof b!=='string')return false;
 if(a===b)return true;
 const x=identity(a),y=identity(b);
 if(x&&y&&(x===y||x.startsWith('ashby:')&&y.startsWith('ashby:')&&x.split(':')[2]===y.split(':')[2]))return true;
 try{return publicUrl(a)===publicUrl(b);}catch{return false;}
}
export function normalizeBatch(values){
 if(!Array.isArray(values)||values.length<1||values.length>20)throw Error('Provide 1–20 exact URLs in order');
 const accepted=[],duplicates=[];
 for(const value of values){
  const url=publicUrl(value);
  if(accepted.some(u=>samePosting(u,url)))duplicates.push(url);else accepted.push(url);
 }
 return {accepted,duplicates};
}
// Only outcomes that definitively precede submission are fresh-attempt candidates.
const freshPrelaunch=new Set(['JOB_REVERIFICATION_FAILED','CDP_UNAVAILABLE','SOURCE_UNAVAILABLE','STALE_VERIFICATION','PRELAUNCH_LEASE_EXPIRED','RESUME_TAILORING_REQUIRED']);
const freshBeforeSubmit=new Set(['QUESTION_UNRESOLVED','ATS_REVIEW_READY','READY_TO_SUBMIT','FORM_NOT_READY','ATS_SCOPE_UNRESOLVED','RESUME_REQUIRED','RESUME_UPLOAD_FAILED','RESUME_UPLOAD_UNVERIFIED','ATS_SUBMISSION_DISABLED','ATS_NAVIGATION_AMBIGUOUS','APPLY_BUTTON_NOT_FOUND','TARGET_VACANCY_MISMATCH','PROFILE_REQUIRED']);
function freshEligible(row,url,now){
 if(!Number.isInteger(row.attempt)||row.attempt>=3||row.origin!=='manual'||row.payload.source!=='owner_url'||row.payload.owner_authorized_fill!==true||row.payload.target_url!==url||row.stop_requested!==0)return false;
 if(row.lease_until!==null&&(!Number.isInteger(row.lease_until)||row.lease_until>now))return false;
 if(row.launch_started===0)return row.state==='BLOCKED'&&freshPrelaunch.has(row.outcome);
 return row.launch_started===1&&['BLOCKED','ACTION_REQUIRED','DRY_RUN_READY'].includes(row.state)&&freshBeforeSubmit.has(row.outcome);
}
export async function queueOwnerUrls(env,values,submit=false){
 if(!batchEnabled(env)||env.EVENT_PREVIEW_ENABLED!=='1'||!env.DB||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Owner URL batch execution not enabled'},409);
 let input;try{input=normalizeBatch(values);}catch(e){return reply({detail:e.message},400);}
 const db=env.DB;
 if(submit){
  if(env.EVENT_AUTO_SUBMIT_ENABLED!=='1'||input.accepted.some(url=>!providerIdentity(url)))return reply({detail:'Authorized submission requires supported exact Ashby, Lever or Greenhouse vacancies'},409);
  const policy=await db.prepare('SELECT enabled FROM event_submission_policy WHERE singleton=1').first();
  if(policy?.enabled!==1)return reply({detail:'Enable verified submission before queuing submission jobs'},409);
 }
 // A prior attempt is never silently repeated or relabelled eligible.
 const [history,applications,active]=await Promise.all([
  db.prepare("SELECT task_id,payload,payload_hash,state,outcome,launch_started,attempt,lease_until,stop_requested,origin FROM event_application_tasks LIMIT 10001").all(),
  db.prepare("SELECT url,status FROM applications LIMIT 10001").all(),
  db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first()
 ]);
 if(!history.success||!applications.success||history.results.length>10000||applications.results.length>10000||!active)return reply({detail:'Authoritative application history unavailable'},503);
 if(active.n)return reply({detail:'Native lane is active'},409);
 const prior=history.results.map(row=>({...row,payload:JSON.parse(row.payload)}));
 const results=input.duplicates.map(url=>({url,state:'DUPLICATE_INPUT'}));
 const now=Math.floor(Date.now()/1000),stamp=new Date(now*1000).toISOString();
 const batch=crypto.randomUUID(),writes=[],entries=[];
 for(const [index,url] of input.accepted.entries()){
  const matches=prior.filter(row=>samePosting(url,row.payload.job_url)||samePosting(url,row.payload.target_url)||matchesQuarantinedPosting(normalizeManualTarget(url)||url,row.payload));
  const held=matches[0];
  if(applications.results.some(row=>['APPLIED','SUBMITTED','ALREADY_APPLIED','CONFIRMED','EXTERNAL_SUBMITTED'].includes(String(row.status).trim().toUpperCase())&&samePosting(url,row.url))){results.push({url,state:'ALREADY_APPLIED'});continue;}
  if(held){
   // An explicit URL starts a clean attempt only if the prior outcome is known
   // pre-submission, no click intent exists, and the previous worker has ended.
   // Never reinterpret an uncertain submission as a failed form fill.
   if(matches.length!==1||!freshEligible(held,url,now)){results.push({url,state:'PREVIOUS_ATTEMPT',previous_state:held.state,outcome:held.outcome});continue;}
   const previous={attempt:held.attempt,state:held.state,outcome:held.outcome,launch_started:held.launch_started,recorded_at:stamp};
   const older=Array.isArray(held.payload.prior_owner_attempts)?held.payload.prior_owner_attempts:[];
   const p={...held.payload,verified_at:stamp,owner_batch_id:batch,owner_batch_index:index,owner_authorized_submit:submit,prior_owner_attempts:[...older,previous].slice(-20)};
   delete p.parked_resume;
   const payload=JSON.stringify(p),hash=await sha(payload);
   const result=await db.prepare(`UPDATE event_application_tasks SET state='QUEUED',outcome=NULL,payload=?,payload_hash=?,lease=NULL,lease_until=NULL,retry_after=0,last_verified_at=NULL,resume_lease=NULL,resume_url=NULL,launch_started=0,updated_at=?
    WHERE task_id=? AND payload_hash=? AND state=? AND outcome=? AND launch_started=? AND attempt=? AND attempt<3 AND stop_requested=0 AND origin='manual' AND (lease_until IS NULL OR lease_until<=?) AND json_extract(payload,'$.source')='owner_url' AND json_extract(payload,'$.owner_authorized_fill')=1
    AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=event_application_tasks.task_id)
    AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE task_id=event_application_tasks.task_id AND state IN ('dispatching','accepted','running','invoking','blocked'))
    AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
    RETURNING task_id`).bind(payload,hash,now,held.task_id,held.payload_hash,held.state,held.outcome,held.launch_started,held.attempt,now).first();
   results.push(result?{url,state:'QUEUED',task_id:result.task_id,fresh_attempt:true,recovered_prelaunch:held.launch_started===0}:{url,state:'PREVIOUS_ATTEMPT',previous_state:held.state,outcome:held.outcome});continue;
  }
  const key='owner-url:'+await sha(identity(url)||url);
  const id=crypto.randomUUID();
  const p={schema_version:1,source:'owner_url',event_id:key,job_key:key,title:'Owner-selected vacancy',company:new URL(url).hostname,job_url:url,target_url:url,profile_platform:'naukri',first_seen_at:stamp,verified_at:stamp,mode:'dry_run',owner_batch_id:batch,owner_batch_index:index,owner_authorized_fill:true,...(submit?{owner_authorized_submit:true}:{})};
  const payload=JSON.stringify(p),hash=await sha(payload);
  // Race-safe exact key; preserve original URL. Do not replace any existing task.
  writes.push(db.prepare("INSERT OR IGNORE INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin) SELECT ?,?,?,?,'QUEUED',?,?,'manual' WHERE NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE json_extract(payload,'$.job_url')=? OR json_extract(payload,'$.target_url')=?) AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))").bind(id,key,payload,hash,now,now,url,url));
  writes.push(db.prepare("INSERT OR IGNORE INTO event_application_receipts(source,event_id,job_key,payload_hash) SELECT 'owner_url',?,?,? WHERE EXISTS(SELECT 1 FROM event_application_tasks WHERE task_id=? AND payload_hash=?)").bind(key,key,hash,id,hash));
  entries.push({url,id});
 }
 if(writes.length){
  const done=await db.batch(writes);
  if(done.some(x=>!x.success))return reply({detail:'Batch acknowledgement uncertain; inspect queue before retry'},502);
  for(let i=0;i<entries.length;i++)results.push({url:entries[i].url,task_id:done[i*2].meta?.changes===1?entries[i].id:null,state:done[i*2].meta?.changes===1?'QUEUED':'PREVIOUS_ATTEMPT_OR_BUSY'});
 }
 return reply({batch_id:batch,queued:results.filter(x=>x.state==='QUEUED').length,results,applications_enabled:submit},202);
}
