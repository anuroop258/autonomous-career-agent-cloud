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
 if(!b||Object.keys(b).length!==1||!portals.has(b.portal))return reply({detail:'Select a supported portal'},400);
 try{
  const [control,legacy,event]=await Promise.all([
   env.DB.prepare('SELECT enabled FROM event_automation_control WHERE singleton=1').first(),
   env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued','running','stopping')").first(),
   env.DB.prepare("SELECT COUNT(*) AS n FROM event_application_tasks WHERE state IN ('QUEUED','CLAIMED','UNKNOWN_OUTCOME')").first()
  ]);
  if(!control||!legacy||!event)return reply({detail:'Execution ledger unavailable'},503);
  if(control.enabled||legacy.n||event.n)return reply({detail:'Stop automation and reconcile active tasks before opening a manual browser'},409);
  const r=await fetch(runner+'/workspace/ticket',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(60000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({portal:b.portal})});
  if(!r.ok)return reply({detail:r.status===409?'Browser is occupied or a launch ticket is already pending':'Private browser unavailable'},r.status===409?409:503);
  const data=await r.json();const u=new URL(data.url);
  if(u.origin!==runner||u.pathname!=='/workspace/'||u.search||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash)||data.mode!=='manual_only')return reply({detail:'Invalid browser ticket'},503);
  return reply({url:u.href,mode:data.mode,expires_in:data.expires_in});
 }catch{return reply({detail:'Private browser unavailable'},503);}
}
