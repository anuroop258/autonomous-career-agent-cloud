import {normalizeManualTarget,matchesQuarantinedPosting} from '../../_lib/manual_job_identity.js';
// Owner-only launch of the existing Railway browser workspace. No worker key or
// session credential is ever returned except the short-lived, one-use fragment.
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer'}});
const portals=new Set(['blank','naukri','linkedin','indeed','shine','timesjobs','glassdoor']);
const runner='https://autonomous-career-agent-private-data-production.up.railway.app';
function exact(a,b){if(!a||typeof b!=='string')return false;let d=a.length^b.length;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return d===0;}
export async function onRequestPost({request,env}){
 if(!env.AUTOMATION_PASSWORD)return reply({detail:'Owner access not configured'},503);
 if(!exact(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Incorrect automation password'},401);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({detail:'Incorrect origin'},403);
 if(!env.DB||env.EVENT_PREVIEW_ENABLED!=='1'||String(env.RAILWAY_RUNNER_API_KEY||'').length<32||String(env.RAILWAY_RUNNER_URL||'').replace(/\/$/,'')!==runner)return reply({detail:'Private browser runtime not configured'},503);
 // A configured Apify credential is not an active execution. Preserve the native
 // lane fence and the D1 checks for active, queued or uncertain work below.
 if(env.OWNER_NATIVE_PORTAL_RUNS_ENABLED==='1')return reply({detail:'Disable native portal execution before opening a manual browser'},409);
 let b;try{b=await request.json();}catch{return reply({detail:'Invalid request'},400);}
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['portal','job_url','login_only'].includes(k))||!portals.has(b.portal))return reply({detail:'Select a supported portal'},400);
 const loginOnly=b.login_only===true;
 if(Object.hasOwn(b,'login_only')&&(!loginOnly||b.portal==='blank'||Object.hasOwn(b,'job_url')))return reply({detail:'Login-only workspace requires a named portal and no vacancy'},400);
 let jobUrl=null;
 if(Object.hasOwn(b,'job_url')){
  if(b.portal!=='blank'||!(jobUrl=normalizeManualTarget(b.job_url)))return reply({detail:'Use a supported exact HTTPS Ashby, Lever or Greenhouse job URL'},400);
  if(!env.GH_DISPATCH_TOKEN||env.GH_REPO_OWNER!=='anuroop258'||env.GH_REPO_NAME!=='autonomous-career-agent-cloud')return reply({detail:'Exact URL execution workflow not configured'},503);
 }
 try{
  const [control,legacy,event]=await Promise.all([
   env.DB.prepare('SELECT enabled FROM event_automation_control WHERE singleton=1').first(),
   env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first(),
   env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE (state IN ('QUEUED','CLAIMED') OR (state='UNKNOWN_OUTCOME' AND stop_requested=0))").first()
  ]);
  if(!control||!legacy||!event)return reply({detail:'Execution ledger unavailable'},503);
  if(legacy.n||!loginOnly&&(control.enabled||event.n))return reply({detail:'Stop automation and reconcile active tasks before opening a manual browser'},409);
  if(jobUrl){
   const history=await env.DB.prepare("SELECT payload FROM event_application_tasks WHERE stop_requested=1 AND (state='UNKNOWN_OUTCOME' OR (state='BLOCKED' AND outcome='SUBMISSION_UNCERTAIN'))").all();
   if(!history.success||!Array.isArray(history.results))return reply({detail:'Vacancy history unavailable'},503);
   if(history.results.some(x=>matchesQuarantinedPosting(jobUrl,JSON.parse(x.payload))))return reply({detail:'Vacancy quarantined: previous submission outcome uncertain. Reconcile before retrying.'},409);
  }
  const r=await fetch(runner+'/workspace/ticket',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(60000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({portal:b.portal,...(loginOnly?{login_only:true}:{}),...(jobUrl?{job_url:jobUrl}:{})})});
  if(!r.ok)return reply({detail:r.status===409?'Browser is occupied: close a connected workspace or reconcile pending execution':'Private browser unavailable'},r.status===409?409:503);
  const data=await r.json();const u=new URL(data.url);
  if(u.origin!==runner||u.pathname!=='/workspace/'||u.search||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash)||u.username||u.password||data.mode!==(loginOnly?'login_only':jobUrl?'exact_fill_only':'manual_only')||!Number.isInteger(data.expires_in)||data.expires_in<1||data.expires_in>60)return reply({detail:'Invalid browser ticket'},503);
  return reply({url:u.href,mode:data.mode,expires_in:data.expires_in});
 }catch{return reply({detail:'Private browser unavailable'},503);}
}
