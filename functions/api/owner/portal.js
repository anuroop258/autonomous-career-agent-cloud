import {configured,startNative,nativeTask,runner,now} from '../../_lib/native_naukri.js';
import {onRequestPost as start} from "../automation/start.js";
import {onRequestPost as stop} from "../automation/stop.js";
const portals=new Set(["naukri","indeed","linkedin","shine","timesjobs","glassdoor"]);
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
function auth(request,env){
  const a=env.AUTOMATION_PASSWORD,b=request.headers.get("X-Automation-Password")||"";
  if(!a)return json({detail:"Owner access not configured"},503);
  let diff=a.length^b.length;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^(b.charCodeAt(i)||0);
  return diff?json({detail:"Incorrect automation password"},401):null;
}
export function portalReadiness(env){
 const approved=new Set(String(env.OWNER_VERIFIED_PORTALS||"").split(",").map(p=>p.trim().toLowerCase()));
 return Object.fromEntries([...portals].map(p=>[p,p==='naukri'&&configured(env)||env.EVENT_PREVIEW_ENABLED!=="1"&&env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==="1"&&approved.has(p)]));
}
export async function onRequestPost({request,env}){
 const denied=auth(request,env);if(denied)return denied;
 let b;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}
 if(!b||typeof b!=="object"||Array.isArray(b)||!portals.has(b.portal))return json({detail:"Unsupported portal"},400);
 const forward=body=>new Request(request.url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 if(b.action==="start"){
  if(Object.keys(b).some(k=>!["action","portal","max_jobs","confirm_submission"].includes(k))||b.confirm_submission!==true||!Number.isInteger(b.max_jobs)||b.max_jobs<1||b.max_jobs>5)return json({detail:"Explicit submission authorization and a 1–5 job limit required"},400);
  if(!portalReadiness(env)[b.portal])return json({detail:"Portal cloud execution remains locked until its live login and non-submitting workflow are verified."},409);
  if(b.portal==='naukri'&&configured(env))return startNative(env,b.max_jobs);
  // Uses the existing manual portal workflow; not the continuous event queue.
  return start({request:forward({portal:b.portal,max_jobs:b.max_jobs,confirmed:true}),env});
 }
 if(b.portal==='naukri'&&['native_intervention','native_resume'].includes(b.action)){
  const task=await nativeTask(env,b.task_id);
  if(!task)return json({detail:'Native task not found'},404);
  if(b.action==='native_intervention'){
   if(Object.keys(b).some(k=>!['action','portal','task_id'].includes(k)))return json({detail:'Invalid intervention'},400);
   const response=await runner(env,'/workspace/intervention-ticket',{task_id:task.task_id});
   if(!response.ok)return json({detail:'Original native browser is unavailable'},409);
   const data=await response.json(),u=new URL(data.url);
   if(data.mode!=='live_intervention'||u.origin!=='https://autonomous-career-agent-private-data-production.up.railway.app'||u.pathname!=='/workspace/'||u.search||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash))return json({detail:'Invalid browser ticket'},503);
   return json(data);
  }
  if(b.confirm_no_submission!==true||Object.keys(b).some(k=>!['action','portal','task_id','confirm_no_submission'].includes(k)))return json({detail:'Explicit no-submission confirmation required'},400);
  const error=String(task.error||'');
  if(!error.startsWith('NATIVE_PAUSE:'))return json({detail:'No live native verification pause'},409);
  const r=await env.DB.prepare("UPDATE tasks SET error=?,updated_at=? WHERE task_id=? AND error=? AND status='running' AND stop_requested=0 RETURNING task_id").bind(error.replace('NATIVE_PAUSE:','NATIVE_RESUME:'),now(),task.task_id,error).first();
  return r?json({task_id:r.task_id,status:'resuming'}):json({detail:'Original verification pause changed'},409);
 }
 if(b.action==="stop"){
  if(Object.keys(b).some(k=>!["action","portal","task_id"].includes(k))||typeof b.task_id!=="string"||!b.task_id||b.task_id.length>100)return json({detail:"Exact portal task ID required"},400);
  if(!env.DB)return json({detail:"Task database unavailable"},503);
  const row=await env.DB.prepare("SELECT portal FROM tasks WHERE task_id=?").bind(b.task_id).first();
  if(!row||row.portal!==b.portal)return json({detail:"Task does not belong to this portal"},404);
  return stop({request:forward({task_id:b.task_id}),env});
 }
 return json({detail:"Unsupported action"},400);
}
