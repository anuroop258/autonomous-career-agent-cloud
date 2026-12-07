// Owner-authenticated access to the original, still-paused Railway desktop.
// No browser creation, direct debugging port, stored bearer URL or submission.
const runner='https://autonomous-career-agent-private-data-production.up.railway.app';
const reply=(d,s=200)=>Response.json(d,{status:s,headers:{'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer'}});
function equal(a,b){if(typeof a!=='string'||!a||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;}
export async function onRequestPost({request,env}){
 if(!env.AUTOMATION_PASSWORD||!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({detail:'Incorrect origin'},403);
 if(!env.DB||env.EVENT_PREVIEW_ENABLED!=='1'||String(env.RAILWAY_RUNNER_API_KEY||'').length<32||String(env.RAILWAY_RUNNER_URL||'').replace(/\/$/,'')!==runner)return reply({detail:'Private runner unavailable'},503);
 let b;try{const raw=await request.text();if(raw.length>512)throw Error();b=JSON.parse(raw);}catch{return reply({detail:'Invalid request'},400);}
 if(!b||Object.keys(b).length!==1||typeof b.task_id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(b.task_id))return reply({detail:'Invalid task'},400);
 try{
  const row=await env.DB.prepare("SELECT task_id FROM event_application_tasks WHERE task_id=? AND ((state='CLAIMED' AND outcome LIKE 'HUMAN_PAUSE:%' AND lease_until>?) OR (state='ACTION_REQUIRED' AND outcome IN ('CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED','ATS_REVIEW_READY')) OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT') OR (state IN ('UNKNOWN_OUTCOME','BLOCKED') AND outcome='SUBMISSION_UNCERTAIN')) AND (stop_requested=0 OR outcome='SUBMISSION_UNCERTAIN') AND launch_started=1").bind(b.task_id,Math.floor(Date.now()/1000)).first();
  // The fallback is inspection-only; heartbeat is bound to a real owner-only
  // original desktop, independently of the replay checkpoint.
  if(!row){
   let retained=null;
   try{retained=await env.DB.prepare("SELECT t.task_id FROM event_application_tasks t JOIN retained_browser_health h ON h.task_id=t.task_id WHERE t.task_id=? AND h.reason='BROWSER_RECOVERY_REQUIRED' AND h.verified=1 AND h.last_seen>=? AND h.expires_at>? AND t.launch_started=1 AND (t.state IN ('ACTION_REQUIRED','DRY_RUN_READY','BLOCKED','UNKNOWN_OUTCOME','CANCELLED') OR (t.state='CLAIMED' AND t.lease_until<=?)) AND coalesce(t.outcome,'') NOT IN ('SUBMITTED','ALREADY_APPLIED')").bind(b.task_id,Math.floor(Date.now()/1000)-180,Math.floor(Date.now()/1000),Math.floor(Date.now()/1000)).first()}catch{}
   if(!retained)return reply({detail:'Live intervention window unavailable; no browser restarted'},409);
  }
  const r=await fetch(runner+'/workspace/intervention-ticket',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({task_id:b.task_id})});
  if(!r.ok)return reply({detail:r.status===409?'Original browser is already connected or verification window expired':'Original browser unavailable'},r.status===409?409:503);
  const data=await r.json(),u=new URL(data.url);
  if(data.mode!=='live_intervention'||u.origin!==runner||u.pathname!=='/workspace/'||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash)||!Number.isInteger(data.expires_in)||data.expires_in<1||data.expires_in>60)return reply({detail:'Invalid intervention ticket'},503);
  return reply({url:u.href,expires_in:data.expires_in,mode:'live_intervention'});
 }catch{return reply({detail:'Original browser unavailable; do not restart the application'},503);}
}
