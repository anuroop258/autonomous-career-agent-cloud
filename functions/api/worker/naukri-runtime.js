import {configured,marker,nativeTask,nativeCallback,nativeProgress,runner,reply,now,uuid,validRun} from '../../_lib/native_naukri.js';
export async function onRequestPost({request,env}){
 if(!configured(env))return reply({detail:'Native runtime unavailable'},503);
 // The internal middleware authenticates X-API-Key; this route never exposes private state to browsers.
 let b;try{b=await request.json()}catch{return reply({detail:'Invalid request'},400)}
 // Read-only diagnostic through the existing authenticated worker endpoint.
 // No job dispatch, no bundle transfer, no Apply, and no profile values.
 if(['auth_probe','auth_probe_result'].includes(b?.action)){
   try{
     const active=await env.DB.prepare("SELECT task_id FROM tasks WHERE status IN ('queued','running','stopping') LIMIT 1").first();
     if(active)return reply({detail:'Execution active'},409);
     const response=await runner(env,'/native-naukri-auth-probe',b.action==='auth_probe'?{}:undefined);
     if(response.status===202)return reply({status:'RUNNING'},202);
     if(!response.ok)return reply({detail:'Auth probe unavailable',provider_status:response.status},response.status===409?409:502);
     const d=await response.json();
     const states=['AUTHENTICATED','LOGIN_UNVERIFIED','LOGIN_REQUIRED','ACCESS_DENIED','RATE_LIMITED','HUMAN_VERIFICATION_REQUIRED','UNEXPECTED_ORIGIN','PROBE_ERROR','SESSION_NOT_RESTORED'];
     return reply({status:states.includes(d.status)?d.status:'PROBE_ERROR',session_restore:['restored','restore_unavailable','no_saved_state'].includes(d.session_restore)?d.session_restore:null,profile_response_status:Number.isInteger(d.profile_response_status)?d.profile_response_status:0,profile_response_verified:d.profile_response_verified===true});
   }catch{return reply({detail:'Read-only probe failed'},503);}
 }
 if(!b||!uuid(b.task_id))return reply({detail:'Invalid task scope'},400);
 try{
 if(['check','reserve','receipt','uncertain','pause','resume_consumed','progress'].includes(b.action))return await nativeCallback(env,b);
 if(!validRun(b.workflow_run_id))return reply({detail:'Workflow identity required'},400);
 let task=await nativeTask(env,b.task_id);if(!task)return reply({detail:'Native task missing'},404);
 if(b.action==='start'){
 if(typeof b.private_bundle!=='string'||b.private_bundle.length>8000000||typeof b.bundle_key!=='string'||!/^[-_a-zA-Z0-9]{43}=$/.test(b.bundle_key))return reply({detail:'Invalid encrypted bundle'},400);
 // The task reservation is the owner authorization. Verify the exact dispatched workflow.
 const run=await fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/runs/'+b.workflow_run_id,
 {redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-Native-Naukri'}});
 if(!run.ok)return reply({detail:'Workflow verification failed'},503);
 const v=await run.json();
 if(v.event!=='workflow_dispatch'||v.head_branch!=='main'||v.display_title!=='CareerAgent / naukri_native / naukri / '+task.task_id||v.repository?.full_name!=='anuroop258/autonomous-career-agent-cloud')return reply({detail:'Workflow scope mismatch'},403);
 const t=now(),row=await env.DB.prepare("UPDATE tasks SET status='running',started_at=COALESCE(started_at,?),updated_at=?,github_run_id=? WHERE task_id=? AND status IN ('queued','running') AND stop_requested=0 AND (github_run_id IS NULL OR github_run_id=?) RETURNING task_id").bind(t,t,b.workflow_run_id,task.task_id,b.workflow_run_id).first();
 if(!row)return reply({detail:'Native task stopped or already owned'},409);
 const response=await runner(env,'/native-naukri-start',{task_id:task.task_id,max_jobs:task.max_jobs,private_bundle:b.private_bundle,bundle_key:b.bundle_key,control_key:request.headers.get('X-API-Key')});
 if(response.status===202)return reply({accepted:true},202);
 return reply({detail:'Railway native start not acknowledged',provider_status:response.status},502);
 }
 if(String(task.github_run_id)!==b.workflow_run_id)return reply({detail:'Workflow identity mismatch'},403);
 if(b.action==='poll'){
 const response=await runner(env,'/native-naukri-result/'+task.task_id);
 if(response.status===202)return reply({status:'RUNNING'},202);
 if(!response.ok)return reply({detail:'Native result unavailable'},response.status===404?404:502);
 const data=await response.json();return reply(data);
 }
 if(b.action==='finish'){
 // Only release after the original Railway runtime is known terminal and its
 // encrypted state has been persisted by the exact workflow.
 const response=await runner(env,'/native-naukri-result/'+task.task_id);
 if(!response.ok||response.status===202)return reply({detail:'Native runtime not terminal'},409);
 const data=await response.json();
 if(data.task_id!==task.task_id||data.status==='RUNNING')return reply({detail:'Result scope mismatch'},409);
 if((data.private_bundle||data.applications_submitted>0)&&b.persisted!==true)return reply({detail:'Encrypted state persistence required'},409);
 const n=await env.DB.prepare("SELECT COUNT(*) AS n FROM native_naukri_intents WHERE task_id=? AND state='CONFIRMED'").bind(task.task_id).first();
 if(!n||n.n!==data.applications_submitted)return reply({detail:'Submission receipt count mismatch'},409);
 const stamp=now(),status=task.stop_requested?'cancelled':['COMPLETE','TIME_BUDGET'].includes(data.status)?'completed':'failed';
 const summary='Native: '+String(data.status).replace(/[^A-Z_]/g,'').slice(0,60)+'; '+nativeProgress({...data,applications_submitted:n.n});
 await env.DB.batch([
 env.DB.prepare("UPDATE native_naukri_intents SET state='UNCERTAIN',updated_at=? WHERE task_id=? AND state='ARMED'").bind(stamp,task.task_id),
 env.DB.prepare("UPDATE tasks SET status=?,finished_at=?,updated_at=?,log_tail=?,error=? WHERE task_id=? AND github_run_id=? AND status IN ('running','stopping')").bind(status,stamp,stamp,summary,status==='completed'?null:(data.browser_retained?'NATIVE_RETAINED: ':'')+summary,task.task_id,b.workflow_run_id)]);
 return reply({ok:true,status,applications_submitted:n.n});
 }
 return reply({detail:'Unsupported native action'},400);
 }catch{return reply({detail:'Native execution or ledger unavailable'},503);}
}
