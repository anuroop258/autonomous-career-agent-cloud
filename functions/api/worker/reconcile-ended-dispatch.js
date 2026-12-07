// Authenticated exact-dispatch recovery; never starts or retries applications.
import {isolateEndedApplication} from '../../_lib/isolated_application.js';
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
// Exact reviewed Karya incident: Railway log 13:15:41Z records worker kill;
// Actions run 47827985049 ended failure; production audit 47831439339
// proves no submission intent or click authorization. Require replacement
// runner revision as additional proof the old detached process cannot survive.
const KARYA='b772fa45-5d9b-4028-83b1-e7254052afb2',TASK='959f9ec8-39c3-4073-9f1a-2a0e7dac6744',RUN='47827985049',REV='31981121af6e6260f25ea36327fbdcef7254f9e1';
const target="task_id='"+TASK+"' AND state='CLAIMED' AND attempt=1 AND launch_started=1 AND lease_until<=? AND json_extract(payload,'$.target_url')='https://job-boards.greenhouse.io/karya/jobs/5469564008'";
const dispatch="dispatch_id='"+KARYA+"' AND workflow_run_id='"+RUN+"' AND task_id='"+TASK+"' AND scope='manual' AND state='blocked'";
const guard="EXISTS(SELECT 1 FROM event_application_tasks WHERE "+target+") AND EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE "+dispatch+") AND NOT EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id='"+TASK+"' OR state='RESERVED') AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' AND task_id<>'"+TASK+"') AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping')) AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing')) AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE dispatch_id<>'"+KARYA+"' AND state IN ('dispatching','accepted','running','invoking','blocked'))";
export async function recoverReviewedKarya(env,fetcher=fetch,t=Math.floor(Date.now()/1000)){
 if(!env.DB||!env.GH_DISPATCH_TOKEN||env.GH_REPO_OWNER!=='anuroop258'||env.GH_REPO_NAME!=='autonomous-career-agent-cloud')return false;
 try{
  if((await env.DB.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE 0 END AS n").bind(t).first())?.n!==1)return false;
  const url=new URL(env.RAILWAY_RUNNER_URL||'');
  if(url.protocol!=='https:'||!/^[-a-z0-9]+\.up\.railway\.app$/.test(url.hostname)||url.pathname!=='/'||url.port||url.username||url.password||url.search||url.hash)return false;
  const health=await fetcher(url.origin+'/health',{redirect:'manual',signal:AbortSignal.timeout(5000)});
  if(!health.ok)return false;
  const h=await health.json();if(h.status!=='ready'||h.engine_revision!==REV)return false;
  const g=await fetcher('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+RUN,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-reviewed-recovery'}});
  const run=g.ok?await g.json():null;
  if(String(run?.id)!==RUN||run?.status!=='completed'||run?.conclusion!=='failure'||run?.display_title!=='Continuous fill '+KARYA||run?.event!=='workflow_dispatch'||run?.repository?.full_name!=='anuroop258/autonomous-career-agent-cloud')return false;
  const r=await env.DB.batch([
    env.DB.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE json('invalid') END").bind(t),
    env.DB.prepare("UPDATE event_application_tasks SET state='BLOCKED',outcome='WORKER_TIMEOUT_BEFORE_CLICK',stop_requested=1,updated_at=? WHERE "+target).bind(t,t),
    env.DB.prepare("UPDATE event_continuous_dispatch SET state='finished',result='verified_timeout_before_click_no_retry',updated_at=? WHERE "+dispatch).bind(t)
  ]);
  return r.length===3&&r.every(x=>x.success)&&r[1].meta?.changes===1&&r[2].meta?.changes===1;
 }catch{return false;}
}
export async function onRequestPost({request,env}){
 if(new URL(request.url).origin!=='https://autonomous-career-agent-cloud.pages.dev')return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 try{
  const raw=await request.text();if(raw.length>200)return reply({detail:'Invalid scope'},400);
  const b=JSON.parse(raw);
  if(!b||Object.keys(b).length!==2||b.confirm!=='RECONCILE_WITHOUT_RETRY'||typeof b.dispatch_id!=='string'||!/^[a-f0-9-]{36}$/.test(b.dispatch_id))return reply({detail:'Invalid scope'},400);
  const repaired=await isolateEndedApplication(env,fetch,Math.floor(Date.now()/1000),b.dispatch_id)|| (b.dispatch_id===KARYA&&await recoverReviewedKarya(env));
  return reply({repaired,applications_enabled:false},repaired?200:409);
 }catch{return reply({detail:'Reconciliation unavailable'},503);}
}
