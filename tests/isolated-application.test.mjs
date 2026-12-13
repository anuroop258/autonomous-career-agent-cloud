import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {isolateEndedApplication} from '../functions/_lib/isolated_application.js';
import {handle as gateway} from '../functions/_lib/event_delivery_preview.js';
import {onRequestPost as submit} from '../functions/api/submission-intent.js';
import {reserveSql,manualReserveSql,dispatchDiagnostics} from '../functions/_lib/continuous_dispatch.js';
const oldUrl='https://jobs.lever.co/fixture/00000000-0000-4000-8000-000000000001/apply';
const newUrl='https://jobs.lever.co/fixture/00000000-0000-4000-8000-000000000002/apply';
const did='c953f204-6d73-4ad7-82bd-6caab13767e2';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const m of ['014_event_delivery_preview','015_event_recovery','016_event_checkpoint_resume','017_event_automation_control','018_event_reverification_health','020_submission_intents','021_continuous_dispatch','022_owner_url_dispatch_scope','023_submission_execution_fence'])db.exec(readFileSync(new URL('../migrations/'+m+'.sql',import.meta.url),'utf8'));
 db.exec('CREATE TABLE tasks(status TEXT); CREATE TABLE IF NOT EXISTS visible_fill_requests(status TEXT); CREATE TABLE applications(url TEXT,status TEXT)');
 db.exec('UPDATE event_automation_control SET enabled=1; UPDATE event_submission_policy SET enabled=1,daily_cap=5');
 const t=Math.floor(Date.now()/1000);
 db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,outcome,created_at,updated_at,origin,lease,lease_until,launch_started,attempt) VALUES('old','old',?,'hash','UNKNOWN_OUTCOME','SUBMISSION_UNCERTAIN',?,?, 'manual','expired',?,1,3)").run(JSON.stringify({job_url:oldUrl,target_url:oldUrl}),t-1000,t-700,t-600);
 db.prepare("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at,armed_at) VALUES('old','old','lever:fixture:00000000-0000-4000-8000-000000000001',3,'expired','one-use',?,'UNCERTAIN',?,?)").run(t-1000,t-700,t-800);
 db.prepare("INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at,workflow_run_id,scope,task_id,result) VALUES(?,'blocked',?,?,'47685133287','manual','old','review_required')").run(did,t-1000,t-700);
 const statement=(sql,args=[])=>({sql,args,bind:(...a)=>statement(sql,a),first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({success:true,results:db.prepare(sql).all(...args)}),run:async()=>({success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}})});
 const env={DB:{prepare:sql=>statement(sql),batch:async statements=>{db.exec('BEGIN');try{const results=[];for(const s of statements){db.prepare(s.sql).all(...s.args);results.push({success:true,meta:{changes:db.prepare('SELECT changes() n').get().n}});}db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}}},EVENT_PREVIEW_ENABLED:'1',EVENT_WORKER_KEY:'w'.repeat(40),EVENT_OWNER_KEY:'o'.repeat(40),EVENT_CONTINUOUS_WAKE_ENABLED:'1',EVENT_OWNER_URL_BATCH_ENABLED:'1',EVENT_AUTO_SUBMIT_ENABLED:'1',EVENT_APPROVED_HOSTS:'jobs.lever.co,boards.greenhouse.io,job-boards.greenhouse.io',CONTINUOUS_DAILY_RUN_CAP:'100',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture'};
 const run={id:47685133287,status:'completed',conclusion:'failure',event:'workflow_dispatch',display_title:'Continuous fill '+did,repository:{full_name:'anuroop258/autonomous-career-agent-cloud'}};
 const fetcher=async()=>Response.json(run);
 const call=async(fn,body,key=env.EVENT_WORKER_KEY)=>fn({env,request:new Request('https://site.example/api',{method:'POST',headers:{'X-Event-Key':key},body:JSON.stringify(body)})});
 const addNew=(url=newUrl,id='new')=>db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin) VALUES(?,?,?,'hash','QUEUED',?,?,'continuous')").run(id,id,JSON.stringify({job_url:url,target_url:url}),t,t);
 return {db,env,t,run,fetcher,call,addNew};
}
test('ended uncertain application is isolated without deleting intent, receipt data or task outcome',async()=>{
 const f=fixture();assert.equal(await isolateEndedApplication(f.env,f.fetcher,f.t),true);
 assert.deepEqual({...f.db.prepare("SELECT state,outcome,stop_requested FROM event_application_tasks WHERE task_id='old'").get()},{state:'UNKNOWN_OUTCOME',outcome:'SUBMISSION_UNCERTAIN',stop_requested:1});
 const i=f.db.prepare("SELECT * FROM event_submission_intents WHERE task_id='old'").get();assert.equal(i.state,'UNCERTAIN');assert.equal(i.permit,'one-use');assert.equal(i.armed_at,f.t-800);
 assert.equal(f.db.prepare('SELECT state FROM event_continuous_dispatch').get().state,'finished');
 const d=await dispatchDiagnostics(f.env,f.t);assert.equal(d.counts.unknown_outcomes,1);assert.equal(d.counts.unisolated_outcomes,0);assert.equal(d.reasons.includes('UNKNOWN_APPLICATION_OUTCOME'),false);assert.equal(d.reasons.includes('PREVIOUS_WORKER_FINISHING'),false);
});
test('next distinct vacancy can reserve the lane, claim, reserve a permit and arm exactly once',async()=>{
 const f=fixture();await isolateEndedApplication(f.env,f.fetcher,f.t);f.addNew();
 assert.ok(f.db.prepare(reserveSql).get('next-dispatch',f.t,f.t,f.t,f.t-86400,100));
 const r=await f.call(ctx=>gateway(ctx,'worker'),{action:'claim',worker:'fixture'});const claim=(await r.json()).task;assert.equal(claim.task_id,'new');
 f.db.prepare("UPDATE event_application_tasks SET launch_started=1,last_verified_at=? WHERE task_id='new'").run(f.t);
 const response=await f.call(submit,{action:'reserve',task_id:'new',lease:claim.lease,mode:'authorized_submit',observed_url:newUrl,resume_verified:true,required_fields_verified:true,same_tab:true,human_challenge:false,final_control_verified:true,history_clear:true});
 assert.equal(response.status,200);const permit=(await response.json()).permit;
 const first=await f.call(submit,{action:'authorize_click',task_id:'new',lease:claim.lease,permit});assert.equal(first.status,200);
 assert.equal((await f.call(submit,{action:'authorize_click',task_id:'new',lease:claim.lease,permit})).status,409);
 assert.equal(f.db.prepare("SELECT state FROM event_submission_intents WHERE task_id='old'").get().state,'UNCERTAIN');
});
test('same Lever posting and apply/query aliases remain blocked from claim',async()=>{
 for(const url of [oldUrl,oldUrl.replace('/apply',''),oldUrl+'?source=other']){
  const f=fixture();await isolateEndedApplication(f.env,f.fetcher,f.t);f.addNew(url,'alias');
  assert.equal((await (await f.call(ctx=>gateway(ctx,'worker'),{action:'claim',worker:'fixture'})).json()).task,null);
 }
});
test('same Greenhouse identity across host aliases is locked without prefix matching another job',async()=>{
 for(const [url,blocked] of [['https://job-boards.greenhouse.io/fixture/jobs/123?gh_src=track',true],['https://boards.greenhouse.io/fixture/jobs/1234',false]]){
  const f=fixture();await isolateEndedApplication(f.env,f.fetcher,f.t);f.db.prepare("UPDATE event_application_tasks SET payload=? WHERE task_id='old'").run(JSON.stringify({job_url:'https://boards.greenhouse.io/fixture/jobs/123',target_url:'https://boards.greenhouse.io/fixture/jobs/123'}));f.addNew(url,'alias');
  const result=(await (await f.call(ctx=>gateway(ctx,'worker'),{action:'claim',worker:'fixture'})).json()).task;assert.equal(result===null,blocked);
 }
});
test('live workflows, unexpired leases and active claims retain the shared lane',async()=>{
 for(const change of ['workflow','lease','claim']){
  const f=fixture();if(change==='workflow')f.run.status='in_progress';if(change==='lease')f.db.prepare("UPDATE event_application_tasks SET lease_until=? WHERE task_id='old'").run(f.t+30);if(change==='claim')f.db.exec("UPDATE event_application_tasks SET state='CLAIMED' WHERE task_id='old'");
  assert.equal(await isolateEndedApplication(f.env,f.fetcher,f.t),false);assert.equal(f.db.prepare('SELECT state FROM event_continuous_dispatch').get().state,'blocked');
 }
});
test('lost metadata, mismatched run and transactional race never unlock',async()=>{
 for(const change of ['missing','run','race']){
  const f=fixture();if(change==='run')f.run.id=1;
  const fetcher=async()=>{if(change==='missing')return new Response('',{status:503});if(change==='race')f.db.exec("UPDATE event_continuous_dispatch SET updated_at=updated_at+1");return Response.json(f.run);};
  assert.equal(await isolateEndedApplication(f.env,fetcher,f.t),false);assert.equal(f.db.prepare("SELECT stop_requested FROM event_application_tasks WHERE task_id='old'").get().stop_requested,0);
 }
});


import {queueOwnerUrls} from '../functions/_lib/owner_url_batch.js';
function prelaunchFixture(){
 const f=fixture();
 f.db.exec("DELETE FROM event_submission_intents; UPDATE event_continuous_dispatch SET state='finished';");
 const p={source:'owner_url',owner_authorized_fill:true,owner_authorized_submit:true,job_url:oldUrl,target_url:oldUrl,verified_at:new Date((f.t-700)*1000).toISOString()};
 f.db.prepare("UPDATE event_application_tasks SET payload=?,state='BLOCKED',outcome='JOB_REVERIFICATION_FAILED',launch_started=0,attempt=1 WHERE task_id='old'").run(JSON.stringify(p));
 return f;
}
test('each manual URL creates an independent task and leaves previous attempts unchanged',async()=>{
 const f=prelaunchFixture();
 const response=await queueOwnerUrls(f.env,[oldUrl],true);assert.equal(response.status,202);
 const d=await response.json();assert.equal(d.queued,1);assert.notEqual(d.results[0].task_id,'old');assert.equal(d.results[0].fresh_attempt,true);
 const row=f.db.prepare("SELECT * FROM event_application_tasks WHERE task_id=?").get(d.results[0].task_id);assert.equal(row.attempt,0);assert.equal(row.state,'QUEUED');assert.equal(row.lease,null);assert.equal(row.launch_started,0);assert.equal(JSON.parse(row.payload).owner_authorized_submit,true);
 assert.equal(f.db.prepare("SELECT outcome FROM event_application_tasks WHERE task_id='old'").get().outcome,'JOB_REVERIFICATION_FAILED');
 const next=await(await queueOwnerUrls(f.env,[oldUrl],true)).json();assert.equal(next.queued,1);assert.notEqual(next.results[0].task_id,row.task_id);
});
test('manual URL ignores ended historical outcomes, but the actual active dispatch retains the lane',async()=>{
 for(const sql of [
  "UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='SUBMISSION_UNCERTAIN'",
  "UPDATE event_application_tasks SET launch_started=1",
  "UPDATE event_application_tasks SET attempt=3",
  "UPDATE event_application_tasks SET stop_requested=1",
  "INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES('old','old','lever:fixture:00000000-0000-4000-8000-000000000001',1,'expired','hold',1,'UNCERTAIN',1)",
  "INSERT INTO applications VALUES('"+oldUrl+"','APPLIED')"
 ]){const f=prelaunchFixture();f.db.exec(sql);const d=await(await queueOwnerUrls(f.env,[oldUrl],true)).json();assert.equal(d.queued,1,sql);assert.ok(f.db.prepare(manualReserveSql).get('fresh-dispatch',f.t,f.t,f.t,f.t-86400,100));}
 for(const sql of ["UPDATE event_application_tasks SET state='CLAIMED'","UPDATE event_continuous_dispatch SET state='blocked'"]){
  const f=prelaunchFixture();f.db.exec(sql);const d=await(await queueOwnerUrls(f.env,[oldUrl],true)).json();assert.equal(d.queued,1);assert.equal(f.db.prepare(manualReserveSql).get('fresh-dispatch',f.t,f.t,f.t,f.t-86400,100),undefined);
 }
});
test('explicit manual duplicate can claim and authorize a new one-use permit; automatic identity remains fenced',async()=>{
 const f=fixture();await isolateEndedApplication(f.env,f.fetcher,f.t);
 f.db.prepare("INSERT INTO applications VALUES(?,'APPLIED')").run(oldUrl);
 const d=await(await queueOwnerUrls(f.env,[oldUrl],true)).json();assert.equal(d.queued,1);
 const task=d.results[0].task_id;
 const dispatch='c953f204-6d73-4ad7-82bd-6caab13767e3';
 assert.ok(f.db.prepare(manualReserveSql).get(dispatch,f.t,f.t,f.t,f.t-86400,100));
 f.db.prepare("UPDATE event_continuous_dispatch SET state='invoking' WHERE dispatch_id=?").run(dispatch);
 const claim=(await(await f.call(ctx=>gateway(ctx,'worker'),{action:'claim',origin:'manual',task_id:task,worker:'fixture'})).json()).task;assert.equal(claim.task_id,task);
 f.db.prepare("UPDATE event_application_tasks SET launch_started=1,last_verified_at=? WHERE task_id=?").run(f.t,task);
 const ready={action:'reserve',task_id:task,lease:claim.lease,mode:'authorized_submit',observed_url:oldUrl,resume_verified:true,required_fields_verified:true,same_tab:true,human_challenge:false,final_control_verified:true,history_clear:true};
 const response=await f.call(submit,ready);assert.equal(response.status,200);
 const permit=(await response.json()).permit;
 assert.equal((await f.call(submit,ready)).status,409);
 const arm={action:'authorize_click',task_id:task,lease:claim.lease,permit};
 assert.equal((await f.call(submit,arm)).status,200);assert.equal((await f.call(submit,arm)).status,409);
 const finish={action:'finish',task_id:task,lease:claim.lease,permit,observed_url:oldUrl,confirmation_kind:'employer_confirmation',evidence_sha256:'a'.repeat(64)};
 assert.equal((await(await f.call(submit,finish)).json()).state,'CONFIRMED');assert.equal((await(await f.call(submit,finish)).json()).state,'CONFIRMED');
 assert.equal(f.db.prepare("SELECT state FROM event_submission_intents WHERE task_id='old'").get().state,'UNCERTAIN');
 assert.equal(f.db.prepare("SELECT posting_identity FROM event_submission_intents WHERE task_id=?").get(task).posting_identity,'lever:fixture:00000000-0000-4000-8000-000000000001#manual:'+task);
 // Isolate the new receipt's task, then exercise automatic reserve against the
 // manual receipt alone, without an applications-table duplicate.
 f.db.prepare("UPDATE event_application_tasks SET state='BLOCKED' WHERE task_id=?").run(task);
 f.db.exec("DELETE FROM applications; DELETE FROM event_submission_intents WHERE task_id='old'");
 f.addNew(oldUrl,'automatic');f.db.prepare("UPDATE event_application_tasks SET state='CLAIMED',lease='auto',lease_until=?,attempt=1,launch_started=1,last_verified_at=? WHERE task_id='automatic'").run(f.t+300,f.t);
 assert.equal((await f.call(submit,{...ready,task_id:'automatic',lease:'auto'})).status,409);
});


function expiredCloudFixture(){
 const f=fixture();
 f.db.exec("UPDATE event_application_tasks SET state='CLAIMED',outcome=NULL WHERE task_id='old'");
 f.env.RAILWAY_RUNNER_URL='https://fixture.up.railway.app';
 f.env.RAILWAY_RUNNER_API_KEY='r'.repeat(40);
 f.fetcher=async url=>url.includes('api.github.com')?Response.json(f.run):Response.json({status:'UNKNOWN_OUTCOME',error_type:'TimeoutError'},{status:502});
 return f;
}
test('expired exact cloud claim with no armed click is retired without claiming a submission',async()=>{
 const f=expiredCloudFixture();f.db.exec('DELETE FROM event_submission_intents');
 assert.equal(await isolateEndedApplication(f.env,f.fetcher,f.t,did),true);
 assert.deepEqual({...f.db.prepare("SELECT state,outcome,stop_requested FROM event_application_tasks WHERE task_id='old'").get()},{state:'BLOCKED',outcome:'WORKER_TIMEOUT_BEFORE_CLICK',stop_requested:1});
 assert.equal(f.db.prepare('SELECT state FROM event_continuous_dispatch').get().state,'finished');
 f.addNew();assert.ok(f.db.prepare(reserveSql).get('next-dispatch',f.t,f.t,f.t,f.t-86400,100));
});
test('expired exact cloud claim preserves armed uncertainty or confirmed receipt',async()=>{
 for(const intent of ['RESERVED','CONFIRMED']){
  const f=expiredCloudFixture();f.db.prepare("UPDATE event_submission_intents SET state=?,confirmation_kind=?,evidence_sha256=?").run(intent,intent==='CONFIRMED'?'employer_confirmation':null,intent==='CONFIRMED'?'a'.repeat(64):null);
  assert.equal(await isolateEndedApplication(f.env,f.fetcher,f.t,did),true);
  const row=f.db.prepare("SELECT state,outcome,stop_requested FROM event_application_tasks WHERE task_id='old'").get();
  assert.equal(row.state,intent==='CONFIRMED'?'BLOCKED':'UNKNOWN_OUTCOME');
  assert.equal(row.outcome,intent==='CONFIRMED'?'SUBMITTED':'SUBMISSION_UNCERTAIN');
  assert.equal(row.stop_requested,1);
  assert.equal(f.db.prepare("SELECT state FROM event_submission_intents").get().state,intent==='CONFIRMED'?'CONFIRMED':'UNCERTAIN');
 }
});
test('expired claim never released while detached worker runs, result unavailable, or wrong dispatch',async()=>{
 for(const status of [202,404,503]){
  const f=expiredCloudFixture();const fetcher=async url=>url.includes('api.github.com')?Response.json(f.run):Response.json({status:'RUNNING'},{status});
  assert.equal(await isolateEndedApplication(f.env,fetcher,f.t,did),false);
  assert.equal(f.db.prepare("SELECT state FROM event_application_tasks WHERE task_id='old'").get().state,'CLAIMED');
 }
 const f=expiredCloudFixture();assert.equal(await isolateEndedApplication(f.env,f.fetcher,f.t,'different'),false);
});


import {recoverReviewedKarya} from '../functions/api/worker/reconcile-ended-dispatch.js';
const karyaDispatch='b772fa45-5d9b-4028-83b1-e7254052afb2',karyaTask='959f9ec8-39c3-4073-9f1a-2a0e7dac6744',karyaRun='47827985049',karyaRev='31981121af6e6260f25ea36327fbdcef7254f9e1';
function karyaFixture(){
 const f=fixture(),url='https://job-boards.greenhouse.io/karya/jobs/5469564008';
 f.db.exec("DELETE FROM event_continuous_dispatch; DELETE FROM event_submission_intents; DELETE FROM event_attempt_history; DELETE FROM event_application_tasks");
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,lease,lease_until,launch_started,attempt) VALUES(?,'karya',?,'hash','CLAIMED',?,?,'manual','expired',?,1,1)").run(karyaTask,JSON.stringify({target_url:url}),f.t-1000,f.t-700,f.t-600);
 f.db.prepare("INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at,workflow_run_id,scope,task_id,result) VALUES(?,'blocked',?,?,?,'manual',?,'review_required')").run(karyaDispatch,f.t-1000,f.t-700,karyaRun,karyaTask);
 f.env.RAILWAY_RUNNER_URL='https://fixture.up.railway.app';
 f.health={status:'ready',engine_revision:karyaRev};
 f.run={id:Number(karyaRun),status:'completed',conclusion:'failure',event:'workflow_dispatch',display_title:'Continuous fill '+karyaDispatch,repository:{full_name:'anuroop258/autonomous-career-agent-cloud'}};
 f.fetcher=async url=>url.includes('railway.app')?Response.json(f.health):Response.json(f.run);
 return f;
}
test('reviewed Karya no-click incident retires only its exact expired task after replacement worker',async()=>{
 const f=karyaFixture();assert.equal(await recoverReviewedKarya(f.env,f.fetcher,f.t),true);
 const row=f.db.prepare("SELECT state,outcome,stop_requested FROM event_application_tasks").get();
 assert.deepEqual({...row},{state:'BLOCKED',outcome:'WORKER_TIMEOUT_BEFORE_CLICK',stop_requested:1});
 assert.equal(f.db.prepare('SELECT state FROM event_continuous_dispatch').get().state,'finished');
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM event_submission_intents').get().n,0);
});
test('reviewed Karya recovery rejects changed revision, any intent, live workflow or fresh lease',async()=>{
 for(const kind of ['revision','intent','workflow','lease']){
  const f=karyaFixture();if(kind==='revision')f.health.engine_revision='old';if(kind==='workflow')f.run.status='in_progress';
  if(kind==='lease')f.db.prepare('UPDATE event_application_tasks SET lease_until=?').run(f.t+10);
  if(kind==='intent')f.db.prepare("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES(?,'karya','fixture',1,'expired','permit',1,'RESERVED',1)").run(karyaTask);
  assert.equal(await recoverReviewedKarya(f.env,f.fetcher,f.t),false,kind);
  assert.equal(f.db.prepare('SELECT state FROM event_continuous_dispatch').get().state,'blocked');
 }
});


import {clearFailed} from '../functions/api/worker/clear-failed-cloud-history.js';
test('clear only unsubmitted historical cloud jobs and preserve submission intent',async()=>{
 const f=fixture();
 f.db.exec("UPDATE event_automation_control SET enabled=0; UPDATE event_continuous_dispatch SET state='finished';");
 const stamp=1796648000;
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,outcome,created_at,updated_at,origin) VALUES('clear','clear',?,'hash','ACTION_REQUIRED','QUESTION_UNRESOLVED',?,?,'manual')").run(JSON.stringify({job_url:newUrl,target_url:newUrl}),stamp,stamp);
 f.db.prepare("INSERT INTO event_application_receipts VALUES('owner_url','clear','clear','hash')").run();
 f.db.prepare("INSERT INTO event_attempt_history(task_id,attempt,state,outcome,recorded_at) VALUES('clear',1,'ACTION_REQUIRED','QUESTION_UNRESOLVED',?)").run(stamp);
 const result=await clearFailed(f.env.DB,f.t);assert.equal(result.cleared,1);assert.equal(result.remaining_eligible,0);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_submission_intents").get().n,1);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_application_tasks WHERE task_id='clear'").get().n,0);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_attempt_history WHERE task_id='clear'").get().n,0);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_application_receipts WHERE job_key='clear'").get().n,0);
});
test('cleanup refuses active automation',async()=>{
 const f=fixture();assert.deepEqual(await clearFailed(f.env.DB,f.t),{blocked:true});
});


import {onRequestPost as retainedHeartbeat,readRetainedHealth} from '../functions/api/owner/retained-browser-status.js';
test('desktop-only recovery heartbeat is visible for failed job and cannot appear for submitted job',async()=>{
 const f=fixture(),id='12345678-1234-4234-8234-123456789abc';
 f.addNew(newUrl,id);f.db.prepare("UPDATE event_application_tasks SET state='BLOCKED',outcome='FORM_ERROR',launch_started=1 WHERE task_id=?").run(id);
 f.env.RAILWAY_RUNNER_API_KEY='r'.repeat(40);
 const beat=()=>retainedHeartbeat({env:f.env,request:new Request('https://site.example/api',{method:'POST',headers:{Authorization:'Bearer '+f.env.RAILWAY_RUNNER_API_KEY},body:JSON.stringify({task_id:id,reason:'BROWSER_RECOVERY_REQUIRED',remaining:2000,verified:true})})});
 assert.equal((await beat()).status,200);
 assert.equal((await readRetainedHealth(f.env.DB))[id].available,true);
 f.db.prepare("UPDATE event_application_tasks SET outcome='SUBMITTED' WHERE task_id=?").run(id);
 assert.equal((await beat()).status,409);
 assert.equal((await readRetainedHealth(f.env.DB))[id],undefined);
});
