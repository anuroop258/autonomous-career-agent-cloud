// Owner-authenticated observation of the existing autonomous Railway desktop.
// No browser creation, direct debugging port, stored bearer URL or submission.
const runner='https://autonomous-career-agent-private-data-production.up.railway.app';
const reply=(d,s=200)=>Response.json(d,{status:s,headers:{'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer'}});
function equal(a,b){if(typeof a!=='string'||!a||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;}
export async function onRequestPost({request,env}){
 if(!env.AUTOMATION_PASSWORD||!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({detail:'Incorrect origin'},403);
 if(!env.DB||env.EVENT_PREVIEW_ENABLED!=='1'||String(env.RAILWAY_RUNNER_API_KEY||'').length<32||String(env.RAILWAY_RUNNER_URL||'').replace(/\/$/,'')!==runner)return reply({detail:'Private runner unavailable'},503);
 let b;try{const raw=await request.text();if(raw.length>512)throw Error();b=JSON.parse(raw);}catch{return reply({detail:'Invalid request'},400);}
 if(!b||Array.isArray(b)||Object.keys(b).length!==0)return reply({detail:'Invalid request'},400);
 try{
  const r=await fetch(runner+'/workspace/observer-ticket',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json'},body:'{}'});
  if(!r.ok)return reply({detail:r.status===409?'No autonomous browser is running, or a viewer is already connected':'Original browser unavailable'},r.status===409?409:503);
  const data=await r.json(),u=new URL(data.url);
  if(data.mode!=='live_observer'||u.origin!==runner||u.pathname!=='/workspace/'||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash)||!Number.isInteger(data.expires_in)||data.expires_in<1||data.expires_in>60)return reply({detail:'Invalid observer ticket'},503);
  return reply({url:u.href,expires_in:data.expires_in,mode:'live_observer'});
 }catch{return reply({detail:'Autonomous viewer unavailable; no execution was changed'},503);}
}
