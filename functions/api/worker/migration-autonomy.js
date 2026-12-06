// Fixed additive release migrations. No arbitrary SQL, no execution or policy enablement.
const m20=[
  "CREATE TABLE IF NOT EXISTS event_submission_policy (\n singleton INTEGER PRIMARY KEY CHECK(singleton=1),\n enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),\n daily_cap INTEGER NOT NULL CHECK(daily_cap BETWEEN 1 AND 5),\n updated_at INTEGER NOT NULL\n)",
  "INSERT OR IGNORE INTO event_submission_policy VALUES(1,0,1,0)",
  "CREATE TABLE IF NOT EXISTS event_submission_intents (\n task_id TEXT PRIMARY KEY REFERENCES event_application_tasks(task_id),\n job_key TEXT NOT NULL UNIQUE,\n posting_identity TEXT NOT NULL UNIQUE,\n attempt INTEGER NOT NULL,\n lease TEXT NOT NULL,\n permit TEXT NOT NULL UNIQUE,\n created_at INTEGER NOT NULL,\n state TEXT NOT NULL CHECK(state IN ('RESERVED','CONFIRMED','UNCERTAIN')),\n confirmation_kind TEXT,\n evidence_sha256 TEXT,\n updated_at INTEGER NOT NULL\n)",
  "CREATE INDEX IF NOT EXISTS event_submission_intents_day ON event_submission_intents(created_at)"
];
const m21=[
  "CREATE TABLE IF NOT EXISTS event_continuous_dispatch (\n dispatch_id TEXT PRIMARY KEY,\n state TEXT NOT NULL CHECK(state IN ('dispatching','accepted','running','invoking','finished','blocked')),\n created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,\n workflow_run_id TEXT, result TEXT\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS event_continuous_single_dispatch ON event_continuous_dispatch((1))\n WHERE state IN ('dispatching','accepted','running','invoking','blocked')",
  "CREATE INDEX IF NOT EXISTS event_continuous_dispatch_recent ON event_continuous_dispatch(created_at)"
];
const m22=[
  "ALTER TABLE event_continuous_dispatch ADD COLUMN scope TEXT NOT NULL DEFAULT 'continuous' CHECK(scope IN ('continuous','manual'))",
  "ALTER TABLE event_continuous_dispatch ADD COLUMN task_id TEXT",
  "CREATE TABLE IF NOT EXISTS visible_fill_requests (workspace_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL)"
];
const m23=[
  "ALTER TABLE event_submission_intents ADD COLUMN armed_at INTEGER",
  "CREATE TRIGGER IF NOT EXISTS event_submission_no_restart\nBEFORE UPDATE OF state ON event_application_tasks\nWHEN NEW.state='QUEUED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=OLD.task_id)\nBEGIN SELECT RAISE(ABORT,'submission intent requires reconciliation; no restart'); END",
  "CREATE TRIGGER IF NOT EXISTS event_submission_terminal\nAFTER UPDATE OF state,outcome ON event_application_tasks\nWHEN NEW.state<>'CLAIMED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=NEW.task_id AND state='CONFIRMED')\nAND (NEW.state<>'BLOCKED' OR coalesce(NEW.outcome,'')<>'SUBMITTED' OR NEW.stop_requested<>1)\nBEGIN UPDATE event_application_tasks SET state='BLOCKED',outcome='SUBMITTED',stop_requested=1 WHERE task_id=NEW.task_id; END",
  "CREATE TRIGGER IF NOT EXISTS event_submission_uncertain\nAFTER UPDATE OF state,outcome ON event_application_tasks\nWHEN NEW.state<>'CLAIMED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=NEW.task_id AND state IN ('RESERVED','UNCERTAIN'))\nAND (NEW.state<>'UNKNOWN_OUTCOME' OR coalesce(NEW.outcome,'')<>'SUBMISSION_UNCERTAIN')\nBEGIN UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='SUBMISSION_UNCERTAIN',stop_requested=1 WHERE task_id=NEW.task_id; END"
];
export const statements=[...m20,...m22,...m23];
const origin='https://autonomous-career-agent-cloud.pages.dev';
const revision='020-submission-intents+022+023-v2';
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private'}});
const equal=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const norm=s=>String(s||'').replace(/\bIF NOT EXISTS\s+/ig,'').replace(/\s+/g,'').replace(/;$/,'').toLowerCase();
const add=(sql,...cols)=>sql.trim().slice(0,-1)+', '+cols.join(', ')+')';
const expectedNew={
 event_submission_policy:m20[0],
 event_submission_intents:add(m20[2],'armed_at INTEGER'),
 event_submission_intents_day:m20[3],
 visible_fill_requests:m22[2],
 event_submission_no_restart:m23[1],
 event_submission_terminal:m23[2],
 event_submission_uncertain:m23[3]
};
const expectedDispatch=add(m21[0],m22[0].split('ADD COLUMN ')[1],m22[1].split('ADD COLUMN ')[1]);
const paused=env=>['EVENT_CONTINUOUS_WAKE_ENABLED','EVENT_AUTO_SUBMIT_ENABLED','OWNER_NATIVE_PORTAL_RUNS_ENABLED','EVENT_OWNER_URL_BATCH_ENABLED'].every(k=>env[k]!=='1');
const idlePredicate="EXISTS(SELECT 1 FROM event_automation_control WHERE singleton=1 AND enabled=0) AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state IN ('QUEUED','CLAIMED','UNKNOWN_OUTCOME')) AND NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping')) AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))";
// Historical ACTION_REQUIRED is a finished attempt, not a live lease. Active visible jobs remain fenced.
const visibleIdle="NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))";
const guard="SELECT CASE WHEN "+idlePredicate+" AND "+visibleIdle+" THEN 1 ELSE json('invalid') END AS migration_guard";
async function schema(db){
 const rows=await db.prepare("SELECT name,sql FROM sqlite_master WHERE name IN ('event_submission_policy','event_submission_intents','event_submission_intents_day','visible_fill_requests','event_submission_no_restart','event_submission_terminal','event_submission_uncertain','event_continuous_dispatch','event_continuous_single_dispatch','event_continuous_dispatch_recent')").all();
 if(!rows.success)throw Error('schema');
 const found=Object.fromEntries(rows.results.map(r=>[r.name,r.sql]));
 const base=norm(found.event_continuous_single_dispatch)===norm(m21[1])&&norm(found.event_continuous_dispatch_recent)===norm(m21[2]);
 const present=Object.keys(expectedNew).filter(n=>Object.hasOwn(found,n)).length;
 // The pre-existing visible browser route creates this exact table before migration 022.
 const compatibleVisible=Object.hasOwn(found,'visible_fill_requests')&&norm(found.visible_fill_requests)===norm(m22[2]);
 if(base&&(present===0||(present===1&&compatibleVisible))&&norm(found.event_continuous_dispatch)===norm(m21[0]))return 'absent';
 if(base&&present===Object.keys(expectedNew).length&&norm(found.event_continuous_dispatch)===norm(expectedDispatch)&&Object.entries(expectedNew).every(([n,s])=>norm(found[n])===norm(s)))return 'verified';
 return 'unexpected';
}
async function counts(db){
 const r=await db.prepare("SELECT (SELECT COUNT(*) FROM event_application_tasks) AS event_tasks,(SELECT COUNT(*) FROM tasks) AS tasks,(SELECT COUNT(*) FROM applications) AS applications,(SELECT COUNT(*) FROM event_continuous_dispatch) AS dispatches,CASE WHEN "+idlePredicate+" THEN 1 ELSE 0 END AS idle").first();
 if(!r||Object.values(r).some(v=>!Number.isInteger(v)||v<0))throw Error('counts');
 const visible=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='visible_fill_requests'").first();
 if(visible){const v=await db.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(CASE WHEN status IN ('dispatching','accepted','executing') THEN 1 ELSE 0 END),0) AS active FROM visible_fill_requests").first();if(!v||![v.n,v.active].every(n=>Number.isInteger(n)&&n>=0))throw Error('visible counts');r.visible_requests=v.n;if(v.active)r.idle=0;}
 else r.visible_requests=0;
 return r;
}
export async function onRequest({request,env}){
 if(new URL(request.url).origin!==origin)return reply({detail:'Production only'},403);
 if(!equal(env.DASHBOARD_API_KEY||env.CLOUD_CONTROL_API_KEY||'',request.headers.get('X-API-Key')||''))return reply({detail:'Unauthorized'},401);
 if(!env.DB||typeof env.DB.withSession!=='function')return reply({detail:'D1 session unavailable'},503);
 try{
  const db=env.DB.withSession('first-primary'),state=await schema(db);
  if(request.method==='GET')return reply({revision,state,verified:state==='verified',flags_paused:paused(env),idle:(await counts(db)).idle===1});
  if(request.method!=='POST')return reply({detail:'Method not allowed'},405);
  const raw=await request.text();if(raw.length>150)return reply({detail:'Invalid confirmation'},400);
  let b;try{b=JSON.parse(raw)}catch{return reply({detail:'Invalid confirmation'},400);}
  if(b?.revision!==revision||b?.confirm!=='ADD_ONLY'||Object.keys(b).length!==2)return reply({detail:'Invalid confirmation'},400);
  if(state==='verified')return reply({revision,verified:true,already_applied:true});
  if(state!=='absent'||!paused(env))return reply({detail:'Unexpected schema or execution flags active; no writes'},409);
  const before=await counts(db);if(before.idle!==1)return reply({detail:'Execution not idle; no writes'},409);
  const bookmark=db.getBookmark(),backup_utc=new Date().toISOString();
  if(typeof bookmark!=='string'||bookmark.length<20)return reply({detail:'Recovery bookmark unavailable; no writes'},503);
  // The guard is evaluated again INSIDE the same D1 transaction to close the preflight race.
  // Create the already-reviewed visible ledger first so the atomic guard can check it even on a fresh database. All changes roll back if the guard fails.
  const results=await db.batch([m22[2],guard,...statements.filter(s=>s!==m22[2])].map(s=>db.prepare(s)));
  if(results.length!==statements.length+1||results.some(r=>!r.success))throw Error('batch');
  const after=await counts(db),final=await schema(db);
  const policy=await db.prepare('SELECT enabled,daily_cap FROM event_submission_policy WHERE singleton=1').first();
  const unchanged=['event_tasks','tasks','applications','dispatches','visible_requests'].every(k=>before[k]===after[k]);
  const verified=final==='verified'&&unchanged&&after.idle===1&&policy?.enabled===0&&policy?.daily_cap===1;
  return reply({revision,verified,unchanged,bookmark,backup_utc,flags_paused:paused(env)},verified?200:409);
 }catch{return reply({detail:'Migration unavailable or ambiguous; inspect before retry'},503);}
}
