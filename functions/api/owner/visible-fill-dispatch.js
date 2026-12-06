import {normalizeManualTarget,matchesQuarantinedPosting,targetSchema} from '../../_lib/manual_job_identity.js';
// Authenticated private Railway workspace -> existing GitHub Actions execution.
// A workspace may request at most one workflow; never repeat ambiguous dispatch.
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const runner='https://autonomous-career-agent-private-data-production.up.railway.app';
const valid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const eq=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string')return false;let n=a.length^b.length;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return n===0};
export function configuration(env){
 return {db:!!env.DB,event:env.EVENT_PREVIEW_ENABLED==='1',native_disabled:env.OWNER_NATIVE_PORTAL_RUNS_ENABLED!=='1',repo:env.GH_REPO_OWNER==='anuroop258'&&env.GH_REPO_NAME==='autonomous-career-agent-cloud',github_token:!!env.GH_DISPATCH_TOKEN,runner_url:String(env.RAILWAY_RUNNER_URL||'').replace(/\/$/,'')===runner,runner_key:String(env.RAILWAY_RUNNER_API_KEY||'').length>=32};
}
export async function dispatchVisible(env,workspace_id,diagnostic=false,job_url=null){
 return fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/visible-fill.yml/dispatches',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'CareerAgent-visible-fill','X-GitHub-Api-Version':'2022-11-28'},body:JSON.stringify({ref:'main',inputs:{workspace_id,diagnostic_only:diagnostic?'true':'false',...(job_url?{job_url}:{})}})});
}
export async function onRequestPost({request,env}){
 if(!eq(env.RAILWAY_RUNNER_API_KEY, (request.headers.get('Authorization')||'').replace(/^Bearer /,''))||!request.headers.get('Authorization')?.startsWith('Bearer '))return reply({detail:'Unauthorized'},401);
 if(!Object.values(configuration(env)).every(Boolean))return reply({detail:'Visible execution not configured',stage:'configuration',checks:configuration(env)},503);
 let b;try{b=await request.json()}catch{return reply({detail:'Invalid request'},400)}
 if(!b||Object.keys(b).some(k=>!['workspace_id','job_url'].includes(k))||!valid(b.workspace_id))return reply({detail:'Invalid workspace'},400);
 if(b.job_url!==undefined){const normalized=normalizeManualTarget(b.job_url);if(!normalized)return reply({detail:'Unsupported job URL'},400);b.job_url=normalized;}
 let stage='ledger';
 try{
  const [control,legacy,event]=await Promise.all([env.DB.prepare('SELECT enabled FROM event_automation_control WHERE singleton=1').first(),env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first(),env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE (state IN ('QUEUED','CLAIMED') OR (state='UNKNOWN_OUTCOME' AND stop_requested=0))").first()]);
  if(!control||!legacy||!event||control.enabled||legacy.n||event.n)return reply({detail:'Another execution is active or requires reconciliation'},409);
  if(b.job_url){
   stage='vacancy_history';
   const history=await env.DB.prepare("SELECT payload FROM event_application_tasks WHERE stop_requested=1 AND (state='UNKNOWN_OUTCOME' OR (state='BLOCKED' AND outcome='SUBMISSION_UNCERTAIN'))").all();
   if(!history.success||!Array.isArray(history.results))return reply({detail:'Vacancy history unavailable',stage},503);
   for(const previous of history.results){if(matchesQuarantinedPosting(b.job_url,JSON.parse(previous.payload)))return reply({detail:'Vacancy quarantined: previous submission outcome uncertain. Reconcile before retrying.',stage,code:'SUBMISSION_UNCERTAIN'},409);}
  }
  stage='workspace_availability';
  const available=await fetch(runner+'/workspace/available',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({workspace_id:b.workspace_id})});
  if(!available.ok||!(await available.json()).available)return reply({detail:'Workspace unavailable',stage,upstream_status:available.status},409);
  stage='reservation';
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS visible_fill_requests (workspace_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL)').run();
  const row=await env.DB.prepare("INSERT INTO visible_fill_requests(workspace_id,status,created_at) VALUES(?,'dispatching',?) ON CONFLICT(workspace_id) DO NOTHING RETURNING workspace_id").bind(b.workspace_id,Math.floor(Date.now()/1000)).first();
  if(!row)return reply({detail:'Workspace already requested; no duplicate dispatch'},409);
  if(b.job_url){await env.DB.prepare(targetSchema).run();await env.DB.prepare('INSERT INTO visible_fill_targets(workspace_id,job_url) VALUES(?,?)').bind(b.workspace_id,b.job_url).run();}
  stage='github_dispatch';
  const r=await dispatchVisible(env,b.workspace_id,false,b.job_url||null);
  stage='acknowledgement';
  await env.DB.prepare('UPDATE visible_fill_requests SET status=? WHERE workspace_id=?').bind(r.status===204?'accepted':'rejected',b.workspace_id).run();
  return r.status===204?reply({accepted:true},202):reply({detail:'Workflow dispatch rejected',stage:'github_dispatch',upstream_status:r.status},502);
 }catch{return reply({detail:'Dispatch not confirmed; do not retry',stage},502)}
}

export async function onRequestGet({request,env}){
 if(!eq(env.RAILWAY_RUNNER_API_KEY,(request.headers.get('Authorization')||'').replace(/^Bearer /,''))||!request.headers.get('Authorization')?.startsWith('Bearer '))return reply({detail:'Unauthorized'},401);
 const id=new URL(request.url).searchParams.get('workspace_id');if(!valid(id))return reply({detail:'Invalid workspace'},400);
 try{const row=await env.DB.prepare('SELECT status FROM visible_fill_requests WHERE workspace_id=?').bind(id).first();return reply({status:row?.status??'not_requested'});}catch{return reply({status:'status_unavailable'},503);}
}
