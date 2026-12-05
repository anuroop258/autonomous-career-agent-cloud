// Narrow delegation for the existing discovery supervisor. Never export the owner key.
import {handle as event} from '../../_lib/event_delivery_preview.js';
import {wake} from '../../_lib/continuous_dispatch.js';
const origin='https://autonomous-career-agent-cloud.pages.dev';
const contextLabel='career-agent:discovery:v1:9698d099-42ed-43c6-b73a-38faf3a0f125';
const reply=(d,s=200)=>Response.json(d,{status:s,headers:{'Cache-Control':'no-store, private'}});
export async function discoveryKey(secret){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(contextLabel))),x=>x.toString(16).padStart(2,'0')).join('');
}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==64||b.length!==64)return false;let v=0;for(let i=0;i<64;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;}
export async function onRequest({request,env}){
 if(new URL(request.url).origin!==origin)return reply({detail:'Production only'},403);
 const secret=env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'';
 if(secret.length<32||String(env.EVENT_OWNER_KEY||'').length<32||!env.DB||env.EVENT_PREVIEW_ENABLED!=='1')return reply({detail:'Discovery not configured'},503);
 if(!equal(await discoveryKey(secret),request.headers.get('X-Discovery-Key')||''))return reply({detail:'Unauthorized'},401);
 const headers={'X-Event-Key':env.EVENT_OWNER_KEY,'Content-Type':'application/json'};
 if(request.method==='GET'){
  return event({env,request:new Request(origin+'/api/automation/event-preview?control=1',{headers})},'owner');
 }
 if(request.method!=='POST')return reply({detail:'Method not allowed'},405);
 let b;try{const raw=await request.text();if(raw.length>24000)throw Error();b=JSON.parse(raw);}catch{return reply({detail:'Invalid body'},400);}
 if(!b||typeof b!=='object'||Array.isArray(b))return reply({detail:'Invalid body'},400);
 if(b.action==='wake'&&Object.keys(b).length===1)return wake(env);
 if(!(b.action==='enqueue'&&b.origin==='continuous'&&Object.keys(b).every(k=>['action','origin','job'].includes(k)))&&!(b.action==='receipt'&&Object.keys(b).every(k=>['action','job'].includes(k)))&&!(b.action==='service_health'&&Object.keys(b).every(k=>['action','state','detail'].includes(k))))return reply({detail:'Discovery scope denied'},403);
 return event({env,request:new Request(origin+'/api/automation/event-preview',{method:'POST',headers,body:JSON.stringify(b)})},'owner');
}
