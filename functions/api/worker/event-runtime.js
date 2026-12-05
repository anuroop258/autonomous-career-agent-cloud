// Existing integration-key protection comes from _middleware. This is fill-only.
import {handle} from '../../_lib/event_delivery_preview.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function runtime(env){
 if(env.EVENT_PREVIEW_ENABLED!=='1'||!env.DB||String(env.EVENT_OWNER_KEY||'').length<32||String(env.EVENT_WORKER_KEY||'').length<32||env.EVENT_OWNER_KEY===env.EVENT_WORKER_KEY)throw Error('Independent event credentials are not ready');
 const url=new URL(env.RAILWAY_RUNNER_URL||'');
 if(url.protocol!=='https:'||!/^[-a-z0-9]+\.up\.railway\.app$/.test(url.hostname)||url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash||String(env.RAILWAY_RUNNER_API_KEY||'').length<32)throw Error('Railway runtime configuration is not ready');
 return url.origin;
}
export async function onRequestGet({env}){
 let stage='configuration';
 try{
  const origin=runtime(env);
  stage='railway_health';
  const response=await fetch(origin+'/health',{redirect:'manual',signal:AbortSignal.timeout(60000)});
  const data=response.ok?await response.json():null;
  if(data?.mode!=='bounded_fill_only'||data?.engine_present!==true||data?.applications_enabled!==false)return reply({ready:false,detail:'Bounded engine deployment is not ready'},503);
  stage='legacy_lane_schema';
  const legacy=await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first();
  if(legacy.n)return reply({ready:false,detail:'Legacy task lane is occupied'},409);
  stage='uncertain_execution_fence';
  const unsafe=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME'").first();
  if(unsafe.n)return reply({ready:false,detail:'Uncertain execution requires reconciliation; queued work preserved',applications_enabled:false},409);
  stage='event_task_schema';
  const queue=await env.DB.prepare("SELECT SUM(CASE WHEN state='QUEUED' THEN 1 ELSE 0 END) AS queued, SUM(CASE WHEN state='CLAIMED' THEN 1 ELSE 0 END) AS claimed FROM event_application_tasks").first();
  return reply({ready:true,mode:'bounded_fill_only',applications_enabled:false,independent_worker_key:true,queued_tasks:queue.queued||0,claimed_tasks:queue.claimed||0});
 }catch{return reply({ready:false,detail:'Event runtime configuration or schema unavailable',stage,configuration_checks:{event_enabled:env.EVENT_PREVIEW_ENABLED==='1',db_bound:!!env.DB,owner_key_ready:String(env.EVENT_OWNER_KEY||'').length>=32,worker_key_ready:String(env.EVENT_WORKER_KEY||'').length>=32,keys_independent:!!env.EVENT_OWNER_KEY&&env.EVENT_OWNER_KEY!==env.EVENT_WORKER_KEY,runner_key_ready:String(env.RAILWAY_RUNNER_API_KEY||'').length>=32}},503);}
}
export async function onRequestPost({request,env}){
 let origin;try{origin=runtime(env);}catch{return reply({detail:'Event runtime not configured'},503);}
 if(env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Native and fill-only lanes must not overlap'},409);
 const text=await request.text();if(text.length>8500000)return reply({detail:'State limit'},413);
 let body;try{body=JSON.parse(text);}catch{return reply({detail:'Invalid JSON'},400);}
 if(!body||Object.keys(body).some(k=>!['operation','confirm_fill_only','private_bundle','bundle_key','candidate'].includes(k))||body.operation!=='fill_only'||body.confirm_fill_only!==true||typeof body.private_bundle!=='string'||body.private_bundle.length>8000000||typeof body.bundle_key!=='string'||!/^[-_a-zA-Z0-9]{43}=$/.test(body.bundle_key))return reply({detail:'Bounded fill-only packet required'},400);
 const active=await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first();
 if(active.n)return reply({detail:'Legacy native lane is active; nothing launched'},409);
 const unsafe=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME'").first();
 if(unsafe.n)return reply({detail:'Uncertain execution requires reconciliation; no provider invoked'},409);
 if(body.candidate){
  const outstanding=await env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state IN ('QUEUED','CLAIMED')").first();
  if(outstanding.n)return reply({detail:'Drain existing event work before a one-off candidate'},409);
  const previous=await env.DB.prepare('SELECT task_id,state,outcome,launch_started,attempt,payload FROM event_application_tasks WHERE job_key=?').bind(body.candidate.job_key).first();
  let gatewayBody={action:'enqueue',origin:'manual',job:body.candidate};
  if(previous){
   const old=JSON.parse(previous.payload);
   if(previous.state!=='BLOCKED'||previous.launch_started!==0||previous.attempt>=3||!['JOB_REVERIFICATION_FAILED','STALE_VERIFICATION'].includes(previous.outcome)||!['job_key','source','title','company','job_url','target_url','profile_platform'].every(k=>old[k]===body.candidate[k]))return reply({detail:'Existing task requires reconciliation; no duplicate or uncertain retry'},409);
   // Only known prelaunch verification failures, never an uncertain browser outcome.
   gatewayBody={action:'restart_reconciled',task_id:previous.task_id,reconciled:true,verified:true,restart_confirmed:true,verified_at:body.candidate.verified_at};
  }
  const enqueue=await handle({env,request:new Request('https://autonomous-career-agent-cloud.pages.dev/api/automation/event-preview',{method:'POST',headers:{'X-Event-Key':env.EVENT_OWNER_KEY,'Content-Type':'application/json'},body:JSON.stringify(gatewayBody)})},'owner');
  if(!enqueue.ok)return reply({detail:'Verified candidate was rejected by the original gateway'},enqueue.status);
 }
 // Authoritative history is provided in memory; never restore an old DB over D1.
 const history=await env.DB.prepare('SELECT url,status FROM applications LIMIT 10001').all();
 if(!history.success||history.results.length>10000)return reply({detail:'Shared history unavailable; no provider invoked'},503);
 try{
  const response=await fetch(origin+'/execute',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(180000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({operation:'fill_only',control_origin:'https://autonomous-career-agent-cloud.pages.dev',worker_key:env.EVENT_WORKER_KEY,private_bundle:body.private_bundle,bundle_key:body.bundle_key,history:history.results})});
  if(!response.ok){
   let diagnostic={};try{diagnostic=await response.json();}catch{}
   const safe=v=>typeof v==='string'&&/^[A-Za-z_]{1,80}$/.test(v)?v:null;
   return reply({status:'UNKNOWN_OUTCOME',detail:'Provider did not acknowledge a completed task; do not retry automatically',upstream_status:response.status,upstream_edge_fallback:response.headers.get('x-railway-fallback')==='true',upstream_failure_class:diagnostic.message==='Application failed to respond'?'railway_edge_unreachable':null,worker_error_type:safe(diagnostic.error_type),worker_stage:safe(diagnostic.worker_stage),worker_http_status:Number.isInteger(diagnostic.worker_http_status)?diagnostic.worker_http_status:null},502);
  }
  const result=await response.json();
  // Preserve encrypted evidence even for an uncertain engine result; never auto-retry it.
  const uncertain=result.applications_submitted!==0;
  return reply({status:uncertain?'UNKNOWN_OUTCOME':result.status,applications_submitted:result.applications_submitted??null,capture_warnings:result.capture_warnings||[],engine_error_types:result.engine_error_types||[],outcome:result.outcome||null,task_id:result.task_id||null,applications_enabled:false,elapsed_seconds:result.elapsed_seconds||null,sampled_process_tree_rss_mb:result.sampled_process_tree_rss_mb||null,private_bundle:result.private_bundle||null});
 }catch{return reply({status:'UNKNOWN_OUTCOME',detail:'Provider acknowledgement unavailable; do not retry automatically'},502);}
}
