// Authenticated exact-dispatch recovery; never starts or retries applications.
import {isolateEndedApplication} from '../../_lib/isolated_application.js';
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
export async function onRequestPost({request,env}){
 if(new URL(request.url).origin!=='https://autonomous-career-agent-cloud.pages.dev')return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 try{
  const raw=await request.text();if(raw.length>200)return reply({detail:'Invalid scope'},400);
  const b=JSON.parse(raw);
  if(!b||Object.keys(b).length!==2||b.confirm!=='RECONCILE_WITHOUT_RETRY'||typeof b.dispatch_id!=='string'||!/^[a-f0-9-]{36}$/.test(b.dispatch_id))return reply({detail:'Invalid scope'},400);
  const repaired=await isolateEndedApplication(env,fetch,Math.floor(Date.now()/1000),b.dispatch_id);
  return reply({repaired,applications_enabled:false},repaired?200:409);
 }catch{return reply({detail:'Reconciliation unavailable'},503);}
}
