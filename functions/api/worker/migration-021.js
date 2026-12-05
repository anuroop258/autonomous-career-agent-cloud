// One narrow, authenticated migration for the existing production D1 binding.
// Fixed additive SQL only. No arbitrary queries, secrets, execution or config changes.
export const statements=[
  "CREATE TABLE IF NOT EXISTS event_continuous_dispatch (\n dispatch_id TEXT PRIMARY KEY,\n state TEXT NOT NULL CHECK(state IN ('dispatching','accepted','running','invoking','finished','blocked')),\n created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,\n workflow_run_id TEXT, result TEXT\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS event_continuous_single_dispatch ON event_continuous_dispatch((1))\n WHERE state IN ('dispatching','accepted','running','invoking','blocked')",
  "CREATE INDEX IF NOT EXISTS event_continuous_dispatch_recent ON event_continuous_dispatch(created_at)"
];
const names=['event_continuous_dispatch','event_continuous_single_dispatch','event_continuous_dispatch_recent'];
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private'}});
const normalize=s=>s.replace(/\bIF NOT EXISTS\s+/ig,'').replace(/\s+/g,' ').trim().toLowerCase();
function equal(a,b){if(typeof a!=='string'||a.length<32||typeof b!=='string'||b.length!==a.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;}
async function schema(db){
 const rows=await db.prepare("SELECT name,sql FROM sqlite_master WHERE name IN ('event_continuous_dispatch','event_continuous_single_dispatch','event_continuous_dispatch_recent')").all();
 if(!rows.success)throw Error('schema');
 return {present:rows.results.length,verified:rows.results.length===3&&names.every((name,i)=>rows.results.some(row=>row.name===name&&typeof row.sql==='string'&&normalize(row.sql)===normalize(statements[i])))};
}
async function counts(db){
 const row=await db.prepare("SELECT (SELECT COUNT(*) FROM event_application_tasks) AS event_tasks,(SELECT COUNT(*) FROM tasks) AS tasks,(SELECT COUNT(*) FROM applications) AS applications,(SELECT COUNT(*) FROM event_application_tasks WHERE state='CLAIMED') AS claimed,(SELECT COUNT(*) FROM tasks WHERE status IN ('queued','running','stopping')) AS active").first();
 if(!row||Object.values(row).some(v=>!Number.isInteger(v)||v<0))throw Error('counts');
 return row;
}
export async function onRequest({request,env}){
 if(new URL(request.url).origin!=='https://autonomous-career-agent-cloud.pages.dev')return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 if(!env.DB||typeof env.DB.withSession!=='function')return reply({detail:'D1 session unavailable'},503);
 try{
  const db=env.DB.withSession('first-primary');
  const state=await schema(db);
  if(request.method==='GET')return reply({migration:'021',verified:state.verified,present:state.present,wake_enabled:env.EVENT_CONTINUOUS_WAKE_ENABLED==='1'});
  if(request.method!=='POST')return reply({detail:'Method not allowed'},405);
  if(env.EVENT_CONTINUOUS_WAKE_ENABLED==='1')return reply({detail:'Wake must remain disabled'},409);
  const raw=await request.text();if(raw.length>100)return reply({detail:'Invalid confirmation'},400);
  let body;try{body=JSON.parse(raw)}catch{return reply({detail:'Invalid confirmation'},400);}
  if(body?.migration!=='021'||body?.confirm!=='ADD_ONLY'||Object.keys(body).length!==2)return reply({detail:'Invalid confirmation'},400);
  if(state.verified)return reply({migration:'021',verified:true,already_applied:true});
  if(state.present!==0)return reply({detail:'Unexpected existing schema; review required'},409);
  const before=await counts(db);
  if(before.claimed||before.active)return reply({detail:'Execution active; migration deferred'},409);
  const bookmark=db.getBookmark(), backup_utc=new Date().toISOString();
  if(typeof bookmark!=='string'||bookmark.length<20)return reply({detail:'Recovery bookmark unavailable; no writes'},503);
  const results=await db.batch(statements.map(s=>db.prepare(s)));
  if(results.length!==3||results.some(r=>!r.success))throw Error('batch');
  const after=await counts(db), final=await schema(db);
  const unchanged=['event_tasks','tasks','applications'].every(k=>before[k]===after[k]);
  return reply({migration:'021',verified:final.verified&&unchanged,bookmark,backup_utc,before,after,unchanged,wake_enabled:false},final.verified&&unchanged?200:409);
 }catch{return reply({detail:'Migration verification unavailable; inspect before retry'},503);}
}
