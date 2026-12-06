import test from 'node:test';
import assert from 'node:assert/strict';
import {configured,wake,handle} from '../functions/_lib/continuous_dispatch.js';
const env={DB:{},EVENT_PREVIEW_ENABLED:'1',EVENT_CONTINUOUS_WAKE_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',EVENT_OWNER_KEY:'a'.repeat(32)};
test('requires explicit wake flag, correct repo, disabled legacy lane and bounded cap',()=>{assert.equal(configured(env),true);for(const v of [{EVENT_CONTINUOUS_WAKE_ENABLED:''},{OWNER_NATIVE_PORTAL_RUNS_ENABLED:'1'},{GH_REPO_NAME:'other'},{CONTINUOUS_DAILY_RUN_CAP:'101'}])assert.equal(configured({...env,...v}),false);});
test('no reserved work means no remote dispatch',async()=>{const result=await wake({...env,DB:{prepare:()=>({bind:()=>({first:async()=>null})})}},()=>{throw Error('must not call')});assert.deepEqual(await result.json(),{status:'idle_or_fenced'});});
test('owner wake rejects wrong secret',async()=>{const r=await handle({env,request:new Request('https://test/api',{method:'POST',body:'{"action":"wake"}'})},'owner');assert.equal(r.status,401);});
test('network acknowledgement loss blocks rather than dispatches again',async()=>{const writes=[];let calls=0;const db={prepare:s=>({bind:(...a)=>({first:async()=>({dispatch_id:a[0]}),run:async()=>writes.push({s,a})})})};const r=await wake({...env,DB:db},async()=>{calls++;throw Error('timeout')});assert.equal(r.status,502);assert.equal(calls,1);assert.equal(writes[0].a[0] instanceof Number,false);assert.ok(writes[0].s.includes("state='blocked'"));});

 
test('dispatch diagnostics distinguish uncertainty, stale lease, native/visible work and cap',async()=>{
 const {dispatchDiagnostics}=await import('../functions/_lib/continuous_dispatch.js');
 const row={enabled:1,continuous_ready:2,manual_queued:0,manual_ready:0,claimed:1,expired_claims:1,unknown_outcomes:1,native_active:1,visible_active:1,dispatch_active:1,dispatch_blocked:1,used_24h:5};
 const result=await dispatchDiagnostics({...env,CONTINUOUS_DAILY_RUN_CAP:'5',DB:{prepare:()=>({bind:()=>({first:async()=>row})})}},1000);
 assert.deepEqual(result.reasons,['UNKNOWN_APPLICATION_OUTCOME','EXPIRED_APPLICATION_LEASE','NATIVE_EXECUTION_ACTIVE','VISIBLE_EXECUTION_ACTIVE','DISPATCH_RECONCILIATION_REQUIRED','DAILY_DISPATCH_LIMIT_REACHED']);
});
test('expired never-launched attempt is isolated without removing a live lane or an intent',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {readFileSync}=await import('node:fs');
 const {recoverPrelaunchSql}=await import('../functions/_lib/continuous_dispatch.js');
 const db=new DatabaseSync(':memory:');
 for(const file of ['014_event_delivery_preview','015_event_recovery','016_event_checkpoint_resume','017_event_automation_control','018_event_reverification_health','020_submission_intents','021_continuous_dispatch','022_owner_url_dispatch_scope','023_submission_execution_fence'])db.exec(readFileSync(new URL('../migrations/'+file+'.sql',import.meta.url),'utf8'));
 db.exec('CREATE TABLE tasks(status TEXT)');
 const insert=db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,attempt,lease,lease_until,launch_started) VALUES(?,?, '{}','hash','CLAIMED',1,1,'continuous',1,'lease',?,?)");
 const recover=()=>db.prepare(recoverPrelaunchSql).get(1000,1000);
 insert.run('a','job-a',900,0);
 db.exec("INSERT INTO visible_fill_requests VALUES('v','accepted',1)");
 assert.equal(recover(),undefined);
 db.exec("UPDATE visible_fill_requests SET status='completed'");
 db.exec("UPDATE event_application_tasks SET launch_started=1 WHERE task_id='a'");
 assert.equal(recover(),undefined);
 db.exec("UPDATE event_application_tasks SET launch_started=0,lease_until=1100 WHERE task_id='a'");
 assert.equal(recover(),undefined);
 db.exec("UPDATE event_application_tasks SET lease_until=900 WHERE task_id='a'");
 db.exec("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES('a','job-a','posting-a',1,'lease','permit',1,'RESERVED',1)");
 assert.equal(recover(),undefined);
 db.exec("DELETE FROM event_submission_intents");
 assert.equal(recover().task_id,'a');
 const final=db.prepare("SELECT state,outcome,stop_requested FROM event_application_tasks WHERE task_id='a'").get();
 assert.equal(final.state,'BLOCKED');assert.equal(final.outcome,'PRELAUNCH_LEASE_EXPIRED');assert.equal(final.stop_requested,1);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM event_attempt_history").get().n,1);
 assert.equal(recover(),undefined);
 db.close();
});

test('owner-authorized run cap 100 remains bounded and keeps live lane fences',async()=>{
 for(const cap of ['6','100'])assert.equal(configured({...env,CONTINUOUS_DAILY_RUN_CAP:cap}),true);
 for(const cap of ['101','0','-1','1.5'])assert.equal(configured({...env,CONTINUOUS_DAILY_RUN_CAP:cap}),false);
 const {dispatchDiagnostics}=await import('../functions/_lib/continuous_dispatch.js');
 const counts={enabled:0,continuous_ready:0,manual_queued:0,manual_ready:0,claimed:0,expired_claims:0,unknown_outcomes:0,native_active:0,visible_active:0,dispatch_active:0,dispatch_blocked:0,used_24h:5};
 const report=await dispatchDiagnostics({...env,CONTINUOUS_DAILY_RUN_CAP:'100',DB:{prepare:()=>({bind:()=>({first:async()=>counts})})}},1000);
 assert.equal(report.reasons.includes('DAILY_DISPATCH_LIMIT_REACHED'),false);
 counts.used_24h=100;
 const exhausted=await dispatchDiagnostics({...env,CONTINUOUS_DAILY_RUN_CAP:'100',DB:{prepare:()=>({bind:()=>({first:async()=>counts})})}},1000);
 assert.equal(exhausted.reasons.includes('DAILY_DISPATCH_LIMIT_REACHED'),true);
});
