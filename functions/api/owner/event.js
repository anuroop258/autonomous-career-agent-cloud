import {failureDiagnostic} from '../../_lib/engine_diagnostic.js';
import {reconcileCompletedDispatch} from '../../_lib/completed_dispatch.js';
import {handle} from "../../_lib/event_delivery_preview.js";
import {readRetainedHealth} from "./retained-browser-status.js";
import {providerIdentity} from "../../_lib/submission_contract.js";
import {queueOwnerUrls,batchEnabled} from "../../_lib/owner_url_batch.js";
import {wake,configured as dispatchConfigured,activeDispatchSql,dispatchDiagnostics} from "../../_lib/continuous_dispatch.js";
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const exact=(a,b)=>{if(!a)return false;let d=a.length^b.length;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return d===0;};
function authorize(request,env){
 if(!env.AUTOMATION_PASSWORD)return reply({detail:"Owner access not configured"},503);
 if(!exact(env.AUTOMATION_PASSWORD,request.headers.get("X-Automation-Password")||""))return reply({detail:"Incorrect automation password"},401);
 return null;
}
async function gateway(request,env,body){
 const url=new URL(request.url);
 const req=new Request(url.origin+"/api/automation/event-preview",{method:body?"POST":"GET",headers:{"X-Event-Key":env.EVENT_OWNER_KEY||"","Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
 return handle({request:req,env},"owner");
}
function configured(env){return env.EVENT_PREVIEW_ENABLED==="1"&&typeof env.EVENT_OWNER_KEY==="string"&&env.EVENT_OWNER_KEY.length>=32&&Boolean(env.DB);}
export async function onRequestGet({request,env}){
 const denied=authorize(request,env);if(denied)return denied;
 if(!configured(env))return reply({available:false,reason:"Event worker and D1 queue are not enabled.",continuous:null,tasks:[],manual_enabled:false});
 try{
  await reconcileCompletedDispatch(env);
  const r=await gateway(request,env);
  if(!r.ok)return reply({available:false,reason:"Event queue unavailable",continuous:null,tasks:[],manual_enabled:false});
  const data=await r.json();
  const ledger=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='event_submission_intents'").first();
  const policy=ledger?await env.DB.prepare("SELECT enabled,daily_cap FROM event_submission_policy WHERE singleton=1").first():null;
  const retained=await readRetainedHealth(env.DB);
  // Metadata only: a draft is available for the current attempt, not proof of submission.
  const draftIds=new Set();
  try{
   const drafts=await env.DB.prepare("SELECT d.task_id FROM assistance_drafts d JOIN event_application_tasks t ON t.task_id=d.task_id AND t.lease=d.lease WHERE d.expires_at>? AND t.stop_requested=0 AND (t.state='ACTION_REQUIRED' OR (t.state='DRY_RUN_READY' AND t.outcome='READY_TO_SUBMIT'))").bind(Math.floor(Date.now()/1000)).all();
   for(const d of drafts.results||[])draftIds.add(d.task_id);
  }catch{} // Older deployments may not have created the draft table yet.
  const diagnostics=new Map();
  try{
   const rows=await env.DB.prepare("SELECT d.task_id,d.result FROM event_continuous_dispatch d WHERE d.task_id IS NOT NULL AND d.result IS NOT NULL AND d.dispatch_id=(SELECT x.dispatch_id FROM event_continuous_dispatch x WHERE x.task_id=d.task_id ORDER BY x.created_at DESC,x.rowid DESC LIMIT 1) ORDER BY d.created_at DESC LIMIT 100").all();
   for(const d of rows.results||[]){try{const v=failureDiagnostic(JSON.parse(d.result).failure_diagnostic);if(v)diagnostics.set(d.task_id,v);}catch{}}
  }catch{}
  const tasks=(data.tasks||[]).map(t=>{
   const p=JSON.parse(t.payload);
   return {task_id:t.task_id,failure_diagnostic:diagnostics.get(t.task_id)||null,draft_available:draftIds.has(t.task_id),retained_browser:retained[t.task_id]||null,title:p.title,company:p.company,target_url:p.target_url,profile_platform:p.profile_platform,state:t.outcome==='SUBMITTED'&&t.state==='BLOCKED'?'SUBMITTED':t.state,live_human_pause:t.state==='CLAIMED'&&String(t.outcome||'').startsWith('HUMAN_PAUSE:')&&t.lease_until>Math.floor(Date.now()/1000)&&!t.stop_requested,origin:t.origin,outcome:t.outcome,stop_requested:Boolean(t.stop_requested),updated_at:t.updated_at,quarantine_available:t.state==='UNKNOWN_OUTCOME'&&['UNKNOWN','LEASE_EXPIRED'].includes(t.outcome)&&t.launch_started===1&&Number.isInteger(t.lease_until)&&t.lease_until<=Math.floor(Date.now()/1000)&&/^https:\/\/jobs\.ashbyhq\.com\//.test(p.target_url)};
  });
  // Aggregate the complete ledger, not just the latest 100 task cards. Do not expose private packet contents.
  const groups=await env.DB.prepare("SELECT CASE WHEN state='BLOCKED' AND outcome='SUBMITTED' THEN 'SUBMITTED' WHEN state='ACTION_REQUIRED' AND outcome='ATS_REVIEW_READY' AND stop_requested=0 THEN 'DRY_RUN_READY' ELSE state END AS state, COUNT(*) AS n FROM event_application_tasks GROUP BY 1").all();
  const counts=Object.fromEntries((groups.results||[]).filter(x=>typeof x.state==="string"&&Number.isInteger(x.n)&&x.n>=0).map(x=>[x.state,x.n]));
  let dispatch={schema_ready:false,continuous_ready:false,manual_ready:false,active:null,used_24h:null,daily_limit:null};
  try{
   const active=await env.DB.prepare(activeDispatchSql).first();
   const used=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_continuous_dispatch WHERE created_at>?").bind(Math.floor(Date.now()/1000)-86400).first();
   const cap=Number(env.CONTINUOUS_DAILY_RUN_CAP||"1");
   dispatch={schema_ready:true,continuous_ready:dispatchConfigured(env),manual_ready:dispatchConfigured(env,"manual"),active:active?{state:active.state}:null,used_24h:Number.isInteger(used?.n)?used.n:null,daily_limit:Number.isInteger(cap)&&cap>=1&&cap<=100?cap:null};
  }catch{}
  let dispatch_diagnostic=null;try{dispatch_diagnostic=await dispatchDiagnostics(env);}catch{}
  return reply({available:true,continuous:data.continuous,tasks,counts,dispatch,dispatch_diagnostic,manual_enabled:env.EVENT_ALLOW_OWNER_MANUAL_PREVIEW==="1",owner_url_batch_enabled:batchEnabled(env),submission:policy?{enabled:policy.enabled===1,daily_cap:policy.daily_cap,available:env.EVENT_AUTO_SUBMIT_ENABLED==='1'}:null});
 }catch{return reply({available:false,reason:"Event schema is not ready; apply reviewed migrations after backup.",continuous:null,tasks:[],manual_enabled:false});}
}
export async function onRequestPost({request,env}){
 const denied=authorize(request,env);if(denied)return denied;
 if(!configured(env))return reply({detail:"Event queue not configured"},503);
 let b;try{b=await request.json();}catch{return reply({detail:"Invalid JSON"},400);}
 if(!b||typeof b!=="object"||Array.isArray(b))return reply({detail:"Invalid request"},400);
 // Master start authorizes the complete verified execution path in one owner action.
 if(b.action==="start_master"||b.action==="start_fill_only"||b.action==="stop_master"){
  if(request.headers.get("Origin")!==new URL(request.url).origin)return reply({detail:"Incorrect origin"},403);
  const db=env.DB,t=Math.floor(Date.now()/1000);
  try{
   if(b.action==="start_master"||b.action==="start_fill_only"){
    const submit=b.action==="start_master";
    await reconcileCompletedDispatch(env);
    if(submit&&(b.confirm_submit!==true||!Number.isInteger(b.daily_cap)||b.daily_cap<1||b.daily_cap>100||Object.keys(b).some(k=>!["action","confirm_submit","daily_cap"].includes(k))))return reply({detail:"Explicit submission authorization and daily limit required"},400);
    if(!submit&&Object.keys(b).some(k=>k!=="action"))return reply({detail:"Invalid fill-only start request"},400);
    if(!dispatchConfigured(env)||(submit&&env.EVENT_AUTO_SUBMIT_ENABLED!=="1")||env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==="1")return reply({detail:submit?"Production discovery dispatch and submission must be configured":"Production discovery dispatch must be configured"},409);
    const [policy,control,active,unsafe]=await Promise.all([
     db.prepare("SELECT singleton FROM event_submission_policy WHERE singleton=1").first(),
     db.prepare("SELECT singleton FROM event_automation_control WHERE singleton=1").first(),
     db.prepare(activeDispatchSql).first(),
     db.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME' AND stop_requested=0").first()
    ]);
    if(!policy||!control||!unsafe)return reply({detail:"Execution ledger unavailable"},503);
    if(active?.state==="blocked"||(!submit&&active)||unsafe.n)return reply({detail:"The previous worker is being verified; completed applications are isolated automatically"},409);
    await db.batch([
     submit?db.prepare("UPDATE event_submission_policy SET enabled=1,daily_cap=?,updated_at=? WHERE singleton=1").bind(b.daily_cap,t)
      :db.prepare("UPDATE event_submission_policy SET enabled=0,updated_at=? WHERE singleton=1").bind(t),
     db.prepare("UPDATE event_automation_control SET enabled=1,updated_at=? WHERE singleton=1").bind(t)
    ]);
    let dispatch=null;try{dispatch=await(await wake(env)).json();}catch{dispatch={status:"wake_unavailable"};}
    return reply({enabled:true,submission_enabled:submit,...(submit?{daily_cap:b.daily_cap}:{}),dispatch});
   }
   if(Object.keys(b).some(k=>k!=="action"))return reply({detail:"Invalid stop request"},400);
   // Stop all event execution, including owner URL batches. Preserve discovered
   // queued vacancies, but cancel explicit queued URLs and revoke final action.
   await db.batch([
    db.prepare("UPDATE event_automation_control SET enabled=0,updated_at=? WHERE singleton=1").bind(t),
    db.prepare("UPDATE event_submission_policy SET enabled=0,updated_at=? WHERE singleton=1").bind(t),
    db.prepare("UPDATE event_application_tasks SET stop_requested=1,updated_at=? WHERE state='CLAIMED'").bind(t),
    db.prepare("UPDATE event_application_tasks SET state='CANCELLED',stop_requested=1,updated_at=? WHERE origin='manual' AND state='QUEUED'").bind(t)
   ]);
   return reply({enabled:false,submission_enabled:false});
  }catch{return reply({detail:"Master control acknowledgement unavailable; refresh status"},503);}
 }
 if(b.action==="set_continuous"&&typeof b.enabled==="boolean"&&Object.keys(b).every(k=>["action","enabled"].includes(k))){
  if(b.enabled&&env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==="1")return reply({detail:"Native and event workers require shared execution fencing before simultaneous enablement"},409);
  return gateway(request,env,b);
 }
 if(b.action==="cancel"&&typeof b.task_id==="string"&&b.task_id.length<=100&&Object.keys(b).every(k=>["action","task_id"].includes(k)))return gateway(request,env,b);
 if(b.action==="resume_parked"){
  if(request.headers.get("Origin")!==new URL(request.url).origin)return reply({detail:"Incorrect origin"},403);
  if(typeof b.task_id!=="string"||!/^[a-f0-9-]{36}$/.test(b.task_id)||b.confirm_no_submission!==true||typeof b.confirm_submit!=="boolean"||Object.keys(b).some(k=>!["action","task_id","confirm_no_submission","confirm_submit"].includes(k)))return reply({detail:"Explicit original-tab verification required"},400);
  if(!dispatchConfigured(env,"manual")||String(env.RAILWAY_RUNNER_API_KEY||"").length<32||String(env.RAILWAY_RUNNER_URL||"").replace(/\/$/,"")!=="https://autonomous-career-agent-private-data-production.up.railway.app")return reply({detail:"Retained browser dispatch not configured"},409);
  try{
   const db=env.DB;
   const row=await db.prepare("SELECT payload,payload_hash,lease,origin FROM event_application_tasks WHERE task_id=? AND ((state='ACTION_REQUIRED' AND outcome IN ('CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED','ATS_REVIEW_READY')) OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT')) AND attempt<3 AND lease IS NOT NULL AND launch_started=1 AND stop_requested=0 AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=event_application_tasks.task_id)").bind(b.task_id).first();
   if(!row)return reply({detail:"No resumable original application"},409);
   const p=JSON.parse(row.payload);
   if(b.confirm_submit){
    const policy=await db.prepare("SELECT enabled FROM event_submission_policy WHERE singleton=1").first();
    if(env.EVENT_AUTO_SUBMIT_ENABLED!=="1"||policy?.enabled!==1||!providerIdentity(p.target_url))return reply({detail:"Verified submission is unavailable for this vacancy"},409);
   }
   const r=await fetch("https://autonomous-career-agent-private-data-production.up.railway.app/workspace/parked-status",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(8000),headers:{Authorization:"Bearer "+env.RAILWAY_RUNNER_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({task_id:b.task_id,ready:true})});
   if(!r.ok)return reply({detail:"Original browser unavailable or vacancy not restored"},409);
   const live=await r.json(),url=live.resume_url;
   if(live.task_id!==b.task_id||typeof url!=="string"||!url.startsWith("https://")||(url!==p.target_url&&(!providerIdentity(url)||providerIdentity(url)!==providerIdentity(p.target_url))))return reply({detail:"Original vacancy identity changed"},409);
   const t=Math.floor(Date.now()/1000),stamp=new Date().toISOString();
   const payload=JSON.stringify({...p,verified_at:stamp,parked_resume:true,owner_authorized_fill:true,owner_authorized_submit:b.confirm_submit});
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))),x=>x.toString(16).padStart(2,"0")).join("");
   const result=await db.prepare("UPDATE event_application_tasks SET state='QUEUED',origin='manual',resume_lease=lease,resume_url=?,payload=?,payload_hash=?,lease=NULL,lease_until=NULL,outcome=NULL,retry_after=0,launch_started=0,updated_at=? WHERE task_id=? AND ((state='ACTION_REQUIRED' AND outcome IN ('CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED','ATS_REVIEW_READY')) OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT')) AND lease=? AND payload_hash=? AND attempt<3 AND stop_requested=0 AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=event_application_tasks.task_id) RETURNING task_id").bind(url,payload,hash,t,b.task_id,row.lease,row.payload_hash).first();
   if(!result)return reply({detail:"Original application state changed"},409);
   let dispatch=null;try{dispatch=await(await wake(env)).json();}catch{dispatch={status:"wake_unavailable"};}
   return reply({queued:true,task_id:result.task_id,dispatch},202);
  }catch{return reply({detail:"Resume acknowledgement unavailable; check queue before retry"},503);}
 }
 if(b.action==="confirm_human_resume"&&b.verified===true&&b.confirm_no_submission===true&&Object.keys(b).every(k=>["action","task_id","pause_reason","verified","confirm_no_submission"].includes(k)))return gateway(request,env,b);
 if(b.action==="quarantine_uncertain"&&b.worker_terminated===true&&b.confirm_no_retry===true&&Object.keys(b).every(k=>["action","task_id","expected_updated_at","worker_terminated","confirm_no_retry"].includes(k)))return gateway(request,env,b);
 if(b.action==="enqueue_url_batch"){
  if(request.headers.get("Origin")!==new URL(request.url).origin)return reply({detail:"Incorrect origin"},403);
  const submit=b.confirm_submit===true;
  if((submit?b.confirm_fill_only!==undefined:b.confirm_fill_only!==true||b.confirm_submit!==undefined)||Object.keys(b).some(k=>!["action","urls","confirm_fill_only","confirm_submit"].includes(k)))return reply({detail:"Explicit URL execution authorization required"},400);
  try{
   const queued=await queueOwnerUrls(env,b.urls,submit);
   if(!queued.ok)return queued;
   const data=await queued.json();
   let dispatch=null;
   if(data.queued>0){try{const result=await wake(env);dispatch=await result.json();}catch{dispatch={status:"wake_unavailable"};}}
   return reply({...data,dispatch},202);
  }catch{return reply({detail:"Queue acknowledgement uncertain; inspect existing tasks before retry"},503);}
 }
 if(b.action==="enqueue_manual"){
  if(env.EVENT_ALLOW_OWNER_MANUAL_PREVIEW!=="1")return reply({detail:"Manual exact-URL preview requires verified worker and shared history"},409);
  if(env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==="1")return reply({detail:"Native and event workers must not overlap"},409);
  if(Object.keys(b).some(k=>!["action","url","title","company","profile_platform","owner_verified"].includes(k))||b.owner_verified!==true||!["naukri","indeed","linkedin"].includes(b.profile_platform)||typeof b.url!=="string"||typeof b.title!=="string"||typeof b.company!=="string")return reply({detail:"Exact URL, role, employer, profile and owner verification required"},400);
  if(!b.title.trim()||!b.company.trim()||b.title.length>512||b.company.length>512||b.url.length>8192)return reply({detail:"Invalid vacancy metadata"},400);
  // The original gateway verifies the approved HTTPS host and immutable target.
  // Manual attestation is not claimed as independently verified discovery evidence.
  let u;try{u=new URL(b.url);if(u.protocol!=="https:"||u.username||u.password||u.port||!u.pathname||b.url.trim()!==b.url)throw Error();}catch{return reply({detail:"Exact HTTPS vacancy URL required"},400);}
  if(["creative hands hr","soul ai"].includes(b.company.trim().toLowerCase()))return reply({detail:"Employer excluded"},400);
  const current=await gateway(request,env);
  if(!current.ok)return reply({detail:"Event queue unavailable"},503);
  const status=await current.json();
  if(!status.continuous?.health?.some(h=>h.service==="worker"&&h.fresh&&h.state==="READY"))return reply({detail:"No verified ready event worker"},409);
  const canonical=u.origin+u.pathname.replace(/\/$/,"")+u.search;
  const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical))),x=>x.toString(16).padStart(2,"0")).join("");
  const stamp=new Date().toISOString();
  return gateway(request,env,{action:"enqueue",origin:"manual",job:{schema_version:1,source:"owner_attested",event_id:key,job_key:"owner_attested:"+key,title:b.title.trim(),company:b.company.trim(),job_url:b.url,target_url:b.url,profile_platform:b.profile_platform,first_seen_at:stamp,verified_at:stamp,eligible:true,verified:true}});
 }
 return reply({detail:"Unsupported action; no application submitted"},400);
}
