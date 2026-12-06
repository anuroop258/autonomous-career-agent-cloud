// Owner-only capacity accounting. No dispatch, queue or submission mutations.
import {configured} from '../../_lib/continuous_dispatch.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||!a||typeof b!=='string')return false;let n=a.length^b.length;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return n===0;};
const integer=(v)=>Number.isSafeInteger(v)&&v>=0;
export async function onRequestGet({request,env}){
 if(!env.AUTOMATION_PASSWORD)return reply({detail:'Owner access not configured'},503);
 if(!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
 if(!env.DB)return reply({detail:'Capacity ledger unavailable'},503);
 const now=Math.floor(Date.now()/1000),since=now-86400;
 try{
  const db=env.DB,query=(sql,...args)=>db.prepare(sql).bind(...args).first();
  const [dispatch,eligible,queue,submission,policy,control]=await Promise.all([
    query("SELECT COUNT(*) AS used,COUNT(CASE WHEN state='finished' THEN 1 END) AS finished,COUNT(CASE WHEN state='blocked' THEN 1 END) AS blocked FROM event_continuous_dispatch WHERE created_at>?",since),
    query("SELECT COUNT(*) AS n FROM event_application_tasks WHERE origin='continuous' AND created_at>?",since),
    query("SELECT COUNT(CASE WHEN state='QUEUED' THEN 1 END) AS queued,COUNT(CASE WHEN state='CLAIMED' THEN 1 END) AS claimed,COUNT(CASE WHEN state='UNKNOWN_OUTCOME' THEN 1 END) AS uncertain FROM event_application_tasks"),
    query("SELECT COUNT(*) AS used,COUNT(CASE WHEN state='CONFIRMED' THEN 1 END) AS confirmed,COUNT(CASE WHEN state='UNCERTAIN' THEN 1 END) AS uncertain FROM event_submission_intents WHERE created_at>?",since),
    query("SELECT enabled,daily_cap FROM event_submission_policy WHERE singleton=1"),
    query("SELECT enabled FROM event_automation_control WHERE singleton=1")
  ]);
  if(![dispatch?.used,dispatch?.finished,dispatch?.blocked,eligible?.n,queue?.queued,queue?.claimed,queue?.uncertain,submission?.used,submission?.confirmed,submission?.uncertain,policy?.daily_cap].every(integer)||!control)throw Error('Invalid ledger');
  const cap=Number(env.CONTINUOUS_DAILY_RUN_CAP||'1'),valid=Number.isInteger(cap)&&cap>=1&&cap<=5;
  return reply({as_of:now,window_seconds:86400,continuous_enabled:control.enabled===1,
    discovery:{eligible_new_queue_entries:eligible.n,unique_jobs_evaluated:null,board_scans:null,reason:'Raw discovery counters are not currently persisted in D1'},
    execution:{concurrent_limit:1,configured:configured(env),daily_cap:valid?cap:null,dispatches_reserved:dispatch.used,dispatches_finished:dispatch.finished,dispatches_blocked:dispatch.blocked,remaining_dispatches:valid?Math.max(0,cap-dispatch.used):null,queued:queue.queued,claimed:queue.claimed,unknown_outcome:queue.uncertain},
    submission:{enabled:policy.enabled===1&&env.EVENT_AUTO_SUBMIT_ENABLED==='1',daily_cap:policy.daily_cap,intents_reserved:submission.used,confirmed:submission.confirmed,uncertain:submission.uncertain,remaining_intents:Math.max(0,policy.daily_cap-submission.used)},
    resource_usage:{cost_per_application_usd:null,reason:'Metered per-attempt resource attribution not available'}});
 }catch{return reply({detail:'Capacity ledger unavailable; no estimates substituted'},503);}
}
