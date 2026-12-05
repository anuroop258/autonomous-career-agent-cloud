// Existing integration-key middleware protects this bounded diagnostic.
// No browser launch, no application queue mutation, no private data reads.
import {configuration,dispatchVisible} from '../owner/visible-fill-dispatch.js';
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store'}});
export async function onRequestGet({env}){
 const checks=configuration(env);let redirect_error_supported=true;
 try{new Request('https://example.com',{redirect:'error'});}catch{redirect_error_supported=false;}
 let counts=null;
 try{const q=await env.DB.prepare('SELECT status,COUNT(*) AS n FROM visible_fill_requests GROUP BY status').all();counts=q.results;}catch{}
 let workflow_status=null;
 if(checks.repo&&checks.github_token){try{const r=await fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/visible-fill.yml',{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CareerAgent-visible-fill','X-GitHub-Api-Version':'2022-11-28'}});workflow_status=r.status;}catch{}}
 return reply({mode:'diagnostic_only',checks,redirect_error_supported,dispatch_counts:counts,workflow_status});
}
export async function onRequestPost({request,env}){
 let b;try{b=await request.json();}catch{return reply({detail:'Invalid diagnostic'},400)}
 if(!b||Object.keys(b).length!==1||b.confirm_diagnostic!==true)return reply({detail:'Diagnostic confirmation required'},400);
 const checks=configuration(env);if(!checks.db||!checks.repo||!checks.github_token)return reply({detail:'Diagnostic configuration unavailable',checks},503);
 const id='d1a60000000000000000000000000001';
 try{
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS visible_fill_requests (workspace_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL)').run();
  const row=await env.DB.prepare("INSERT INTO visible_fill_requests(workspace_id,status,created_at) VALUES(?,'diagnostic_reserved',?) ON CONFLICT(workspace_id) DO NOTHING RETURNING workspace_id").bind(id,Math.floor(Date.now()/1000)).first();
  if(!row)return reply({detail:'Diagnostic already reserved; inspect Actions'},409);
  const r=await dispatchVisible(env,id,true);
  await env.DB.prepare('UPDATE visible_fill_requests SET status=? WHERE workspace_id=?').bind(r.status===204?'diagnostic_accepted':'diagnostic_rejected',id).run();
  return reply({mode:'diagnostic_only',upstream_status:r.status,accepted:r.status===204,applications_enabled:false},r.status===204?202:502);
 }catch{return reply({detail:'Diagnostic outcome uncertain; do not retry',applications_enabled:false},502);}
}
