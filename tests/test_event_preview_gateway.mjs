import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from '../functions/_lib/event_delivery_preview.js';
const schema=readFileSync(new URL('../migrations/014_event_delivery_preview.sql',import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(schema);db.exec(readFileSync(new URL('../migrations/015_event_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/016_event_checkpoint_resume.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/017_event_automation_control.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/018_event_reverification_health.sql',import.meta.url),'utf8'));
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>db.prepare(sql).run(...args)});
 const env={DB:{prepare:sql=>wrap(sql),batch:async xs=>{db.exec('BEGIN');try{for(const x of xs)await x.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}},EVENT_OWNER_KEY:'o'.repeat(40),EVENT_WORKER_KEY:'w'.repeat(40),EVENT_PREVIEW_ENABLED:'1',EVENT_APPROVED_HOSTS:'jobs.example.com'};
 const call=async(role,b,key=env[role==='owner'?'EVENT_OWNER_KEY':'EVENT_WORKER_KEY'])=>{const r=await handle({env,request:new Request('https://example.test/api',{method:b?'POST':'GET',headers:{'X-Event-Key':key},...(b?{body:JSON.stringify(b)}:{})})},role);return {status:r.status,body:await r.json()}};
 const t=new Date().toISOString(),url='https://jobs.example.com/careers/?role=ai%2Fagent&lang=en#form';
 const job={schema_version:1,source:'official',event_id:'e1',job_key:'official:board:1',title:'Engineer',company:'Fixture',job_url:url,target_url:url,profile_platform:'naukri',first_seen_at:t,verified_at:t,verified:true,eligible:true};
 return {db,env,call,job};
}
test('auth, preview disabled and unapproved hosts',async()=>{const f=fixture();assert.equal((await f.call('owner',{action:'enqueue',job:f.job},'wrong')).status,401);assert.equal((await f.call('owner',{action:'enqueue',job:{...f.job,target_url:'https://127.0.0.1/job'}})).status,400);f.env.EVENT_PREVIEW_ENABLED='0';assert.equal((await f.call('owner',{action:'enqueue',job:f.job})).status,503);});
test('exact target preserved, duplicate events and aliases, conflict rejected',async()=>{const f=fixture();const a=await f.call('owner',{action:'enqueue',job:f.job});assert.equal(a.status,202);assert.equal((await f.call('owner',{action:'enqueue',job:f.job})).body.task_id,a.body.task_id);assert.equal((await f.call('owner',{action:'enqueue',job:{...f.job,event_id:'e2'}})).body.task_id,a.body.task_id);assert.equal((await f.call('owner',{action:'enqueue',job:{...f.job,event_id:'e3',target_url:f.job.target_url+'x'}})).status,409);const c=(await f.call('worker',{action:'claim',worker:'test'})).body.task;assert.equal(JSON.parse(c.payload).target_url,f.job.target_url);assert.equal(JSON.parse(c.payload).mode,'dry_run');assert.equal((await f.call('worker',{action:'claim',worker:'other'})).body.task,null);});
test('stale and unattested payloads fail',async()=>{const f=fixture();assert.equal((await f.call('owner',{action:'enqueue',job:{...f.job,verified:false}})).status,400);assert.equal((await f.call('owner',{action:'enqueue',job:{...f.job,first_seen_at:'2020-01-01T00:00:00Z',verified_at:'2020-01-01T00:00:00Z'}})).status,400);});
test('human checkpoint persists; no automatic retry; explicit restart limited',async()=>{const f=fixture();const a=await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;assert.equal((await f.call('worker',{action:'finish',task_id:c.task_id,lease:'wrong',outcome:'READY_TO_SUBMIT'})).status,409);await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});assert.equal((await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'CAPTCHA_REQUIRED'})).body.state,'ACTION_REQUIRED');assert.equal((await f.call('worker',{action:'claim',worker:'two'})).body.task,null);assert.equal((await f.call('owner')).body.tasks[0].state,'ACTION_REQUIRED');assert.equal((await f.call('owner',{action:'restart_after_manual',task_id:a.body.task_id})).status,400);assert.equal((await f.call('owner',{action:'restart_after_manual',task_id:a.body.task_id,restart_confirmed:true,verified:true,verified_at:new Date().toISOString()})).body.state,'QUEUED');const c2=(await f.call('worker',{action:'claim',worker:'two'})).body.task;await f.call('worker',{action:'begin',task_id:c2.task_id,lease:c2.lease});assert.equal((await f.call('worker',{action:'finish',task_id:c2.task_id,lease:c2.lease,outcome:'CAPTCHA_REQUIRED'})).body.state,'ACTION_REQUIRED');assert.equal((await f.call('owner',{action:'restart_after_manual',task_id:a.body.task_id,restart_confirmed:true,verified:true,verified_at:new Date().toISOString()})).status,409);});
test('lost lease becomes unknown; no retry; stop persists',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('owner',{action:'cancel',task_id:c.task_id});assert.equal((await f.call('worker',{action:'heartbeat',task_id:c.task_id,lease:c.lease})).body.stop_requested,1);f.db.prepare('UPDATE event_application_tasks SET lease_until=0').run();assert.equal((await f.call('worker',{action:'claim',worker:'other'})).body.task,null);assert.equal((await f.call('owner')).body.tasks[0].state,'UNKNOWN_OUTCOME');});
test('submit result never becomes confirmed in dry-run preview',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});assert.equal((await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'SUBMITTED'})).body.state,'UNKNOWN_OUTCOME');});
test('CDP outage delayed retry capped, attempt transitions durable',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});for(let i=0;i<3;i++){const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;assert.ok(c);const r=await f.call('worker',{action:'defer_prelaunch',task_id:c.task_id,lease:c.lease,outcome:'CDP_UNAVAILABLE'});assert.equal(r.body.state,i===2?'BLOCKED':'QUEUED');assert.equal((await f.call('worker',{action:'claim',worker:'two'})).body.task,null);f.db.prepare('UPDATE event_application_tasks SET retry_after=0').run();}assert.equal(f.db.prepare('SELECT count(*) n FROM event_attempt_history').get().n,6);});
test('once launch begins retry denied, duplicate begin denied',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;const x={task_id:c.task_id,lease:c.lease};assert.equal((await f.call('worker',{action:'begin',...x})).status,200);assert.equal((await f.call('worker',{action:'begin',...x})).status,409);assert.equal((await f.call('worker',{action:'defer_prelaunch',...x,outcome:'CDP_UNAVAILABLE'})).status,409);});
test('worker cannot report ready before launch authorization',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;assert.equal((await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'READY_TO_SUBMIT'})).status,409);});
test('same-tab continuation requires owner reconciliation and preserves original URL',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'CAPTCHA_REQUIRED'});const body={action:'resume_checkpoint',task_id:c.task_id,resume_confirmed:true,verified:true,reconciled:true,verified_at:new Date().toISOString(),resume_url:'https://jobs.example.com/form?id=1#step2'};assert.equal((await f.call('owner',{...body,reconciled:false})).status,400);assert.equal((await f.call('owner',{...body,resume_url:'https://evil.test/x'})).status,400);assert.equal((await f.call('owner',body)).body.state,'QUEUED');const c2=(await f.call('worker',{action:'claim',worker:'two'})).body.task;assert.equal(c2.resume_lease,c.lease);assert.equal(c2.resume_url,body.resume_url);assert.equal(JSON.parse(c2.payload).target_url,f.job.target_url);assert.equal((await f.call('worker',{action:'finish',task_id:c2.task_id,lease:c2.lease,outcome:'RECOVERY_TAB_LOST'})).body.state,'ACTION_REQUIRED');});
test('unexpected submission and already applied may not be resumed',async()=>{for(const outcome of ['UNEXPECTED_SUBMISSION','ALREADY_APPLIED']){const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome});assert.equal((await f.call('owner',{action:'resume_checkpoint',task_id:c.task_id,resume_confirmed:true,verified:true,reconciled:true,verified_at:new Date().toISOString(),resume_url:f.job.target_url})).status,409);}});
test('lost browser explicit reconciled restart preserves original vacancy',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});f.db.prepare('UPDATE event_application_tasks SET lease_until=0').run();await f.call('worker',{action:'claim',worker:'two'});const a={action:'restart_reconciled',task_id:c.task_id,verified:true,reconciled:true,restart_confirmed:true,verified_at:new Date().toISOString()};assert.equal((await f.call('owner',{...a,reconciled:false})).status,400);assert.equal((await f.call('owner',a)).body.state,'QUEUED');const c2=(await f.call('worker',{action:'claim',worker:'two'})).body.task;assert.equal(c2.resume_lease,null);assert.equal(JSON.parse(c2.payload).target_url,f.job.target_url);});

test('continuous off by default, manual unaffected, switch survives requests',async()=>{const f=fixture();assert.equal((await f.call('owner')).body.continuous.enabled,false);assert.equal((await f.call('owner',{action:'enqueue',origin:'continuous',job:f.job})).status,409);assert.equal((await f.call('owner',{action:'enqueue',job:f.job})).status,202);assert.ok((await f.call('worker',{action:'claim',worker:'one'})).body.task);assert.equal((await f.call('worker',{action:'set_continuous',enabled:true})).status,400);});
test('continuous switch pauses queue and stops its own active work only',async()=>{const f=fixture();await f.call('owner',{action:'set_continuous',enabled:true});assert.equal((await f.call('owner')).body.continuous.enabled,true);const a=await f.call('owner',{action:'enqueue',origin:'continuous',job:f.job});assert.equal(a.status,202);await f.call('owner',{action:'set_continuous',enabled:false});assert.equal((await f.call('worker',{action:'claim',worker:'one'})).body.task,null);await f.call('owner',{action:'set_continuous',enabled:true});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;assert.equal(c.task_id,a.body.task_id);await f.call('owner',{action:'set_continuous',enabled:false});assert.equal((await f.call('worker',{action:'heartbeat',task_id:c.task_id,lease:c.lease})).body.stop_requested,1);assert.equal((await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease})).status,409);});
test('switch off does not stop independent manual claim',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('owner',{action:'set_continuous',enabled:false});assert.equal((await f.call('worker',{action:'heartbeat',task_id:c.task_id,lease:c.lease})).body.stop_requested,0);assert.equal((await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease})).status,200);});


test('worker error before and after launch atomically pauses all provider claims',async()=>{for(const begin of [false,true]){const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;const x={task_id:c.task_id,lease:c.lease};if(begin)await f.call('worker',{action:'begin',...x});assert.equal((await f.call('worker',{action:'finish',...x,lease:'wrong',outcome:'WORKER_ERROR'})).status,409);assert.equal((await f.call('worker',{action:'finish',...x,outcome:'WORKER_ERROR'})).body.state,'UNKNOWN_OUTCOME');assert.equal((await f.call('worker',{action:'claim',worker:'two'})).body.task,null);await f.call('owner',{action:'enqueue',job:{...f.job,event_id:'other',job_key:'other',job_url:f.job.job_url+'x',target_url:f.job.target_url+'x'}});assert.equal((await f.call('worker',{action:'claim',worker:'two'})).body.task,null);assert.equal(f.db.prepare("SELECT count(*) n FROM event_application_tasks WHERE state='QUEUED'").get().n,1);}});
test('continuous claims require independent fresh revalidation before launch',async()=>{const f=fixture();await f.call('owner',{action:'set_continuous',enabled:true});await f.call('owner',{action:'enqueue',origin:'continuous',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;const x={task_id:c.task_id,lease:c.lease};assert.equal(c.origin,'continuous');assert.equal((await f.call('worker',{action:'begin',...x})).status,409);assert.equal((await f.call('worker',{action:'reverify',...x,verified_at:new Date(Date.now()-120000).toISOString()})).status,400);assert.equal((await f.call('worker',{action:'reverify',...x,verified_at:new Date().toISOString()})).status,200);assert.equal((await f.call('worker',{action:'begin',...x})).status,200);});
test('health is distinct from requested enabled state and expires',async()=>{const f=fixture();await f.call('owner',{action:'set_continuous',enabled:true});assert.equal((await f.call('owner')).body.continuous.operational,false);await f.call('worker',{action:'service_health',state:'READY',detail:'worker available'});await f.call('owner',{action:'service_health',state:'READY',detail:'boards refreshed'});assert.equal((await f.call('owner')).body.continuous.operational,true);f.db.prepare("UPDATE event_service_health SET updated_at=0 WHERE service='worker'").run();assert.equal((await f.call('owner')).body.continuous.operational,false);});
test('source outage defers before launch only and revoked vacancy blocks',async()=>{const f=fixture();await f.call('owner',{action:'set_continuous',enabled:true});await f.call('owner',{action:'enqueue',origin:'continuous',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;assert.equal((await f.call('worker',{action:'defer_prelaunch',task_id:c.task_id,lease:c.lease,outcome:'SOURCE_UNAVAILABLE'})).body.state,'QUEUED');f.db.prepare('UPDATE event_application_tasks SET retry_after=0').run();const d=(await f.call('worker',{action:'claim',worker:'two'})).body.task;assert.equal((await f.call('worker',{action:'finish',task_id:d.task_id,lease:d.lease,outcome:'JOB_REVERIFICATION_FAILED'})).body.state,'BLOCKED');});
test('stale receipt lookup returns original task without authorizing launch',async()=>{const f=fixture();const a=await f.call('owner',{action:'enqueue',job:f.job});const old={...f.job,verified_at:'2020-01-01T00:00:00Z'};assert.equal((await f.call('owner',{action:'receipt',job:old})).body.task_id,a.body.task_id);assert.equal((await f.call('owner',{action:'receipt',job:{...old,target_url:old.target_url+'x'}})).status,409);assert.equal((await f.call('owner',{action:'receipt',job:{...old,event_id:'missing'}})).body.task_id,null);});
test('ATS review is manual, and uncertain submission is not restartable',async()=>{for(const outcome of ['ATS_REVIEW_READY','ATS_REVIEW_REQUIRED','AUTH_MANUAL_REQUIRED','SUBMISSION_UNCERTAIN']){const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});const r=await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome});assert.equal(r.body.state,outcome==='SUBMISSION_UNCERTAIN'?'UNKNOWN_OUTCOME':'ACTION_REQUIRED');if(outcome==='SUBMISSION_UNCERTAIN'){const rr=await f.call('owner',{action:'restart_reconciled',task_id:c.task_id,verified:true,reconciled:true,restart_confirmed:true,verified_at:new Date().toISOString()});assert.equal(rr.status,409);}}});

test('owner can isolate an expired terminated Ashby attempt without clearing uncertainty or retrying aliases',async()=>{
 const f=fixture();f.env.EVENT_APPROVED_HOSTS='jobs.ashbyhq.com';
 const url='https://jobs.ashbyhq.com/example/3763c791-a387-4078-9ca4-00cbfbf9b1a6';
 const job={...f.job,job_url:url,target_url:url};
 const a=await f.call('owner',{action:'enqueue',job});assert.equal(a.status,202);
 const c=(await f.call('worker',{action:'claim',worker:'test'})).body.task;
 await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});
 await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'UNKNOWN'});
 let row=f.db.prepare('SELECT * FROM event_application_tasks WHERE task_id=?').get(c.task_id);
 const q={action:'quarantine_uncertain',task_id:c.task_id,expected_updated_at:row.updated_at,worker_terminated:true,confirm_no_retry:true};
 assert.equal((await f.call('owner',q)).status,409);
 f.db.prepare('UPDATE event_application_tasks SET lease_until=0 WHERE task_id=?').run(c.task_id);
 // An alias already queued before isolation must also be blocked from claim.
 const alias={...job,event_id:'alias',job_key:'owner_attested:alias',job_url:url+'/application?source=test',target_url:url+'/application?source=test'};
 assert.equal((await f.call('owner',{action:'enqueue',job:alias})).status,202);
 assert.equal((await f.call('worker',{action:'claim',worker:'test'})).body.task,null);
 assert.equal((await f.call('worker',q)).status,400);
 assert.equal((await f.call('owner',{...q,worker_terminated:false})).status,400);
 const isolated=await f.call('owner',q);assert.equal(isolated.status,200);assert.equal(isolated.body.outcome,'SUBMISSION_UNCERTAIN');
 row=f.db.prepare('SELECT * FROM event_application_tasks WHERE task_id=?').get(c.task_id);
 assert.equal(row.state,'BLOCKED');assert.equal(row.stop_requested,1);assert.equal(row.launch_started,1);assert.equal(row.attempt,1);
 assert.equal(f.db.prepare("SELECT count(*) n FROM event_attempt_history WHERE task_id=? AND state='UNKNOWN_OUTCOME'").get(c.task_id).n,1);
 assert.equal((await f.call('owner',{action:'restart_reconciled',task_id:c.task_id,verified:true,reconciled:true,restart_confirmed:true,verified_at:new Date().toISOString()})).status,409);
 assert.equal((await f.call('owner',{action:'enqueue',job:{...alias,event_id:'another',job_key:'new-alias'}})).status,409);
 const otherUrl='https://jobs.ashbyhq.com/example/11111111-2222-3333-4444-555555555555';
 const other=await f.call('owner',{action:'enqueue',job:{...job,event_id:'different',job_key:'different',job_url:otherUrl,target_url:otherUrl}});assert.equal(other.status,202);
 assert.equal((await f.call('worker',{action:'claim',worker:'test'})).body.task.task_id,other.body.task_id);
});

test('bounded human pause retains the lease, requires owner approval and permits only one same-lease resume',async()=>{
 const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});
 const c=(await f.call('worker',{action:'claim',worker:'test'})).body.task;
 const ident={task_id:c.task_id,lease:c.lease};
 assert.equal((await f.call('worker',{action:'pause_human',...ident,outcome:'CAPTCHA_REQUIRED'})).status,409);
 await f.call('worker',{action:'begin',...ident});
 assert.equal((await f.call('worker',{action:'pause_human',...ident,outcome:'READY_TO_SUBMIT'})).status,400);
 assert.equal((await f.call('worker',{action:'pause_human',...ident,outcome:'CAPTCHA_REQUIRED'})).body.outcome,'HUMAN_PAUSE:CAPTCHA_REQUIRED');
 await f.call('owner',{action:'enqueue',job:{...f.job,job_key:'other',event_id:'other',job_url:f.job.job_url+'2',target_url:f.job.target_url+'2'}});
 assert.equal((await f.call('worker',{action:'claim',worker:'other'})).body.task,null);
 assert.equal((await f.call('worker',{action:'begin_human_resume',...ident})).status,409);
 const confirm={action:'confirm_human_resume',task_id:c.task_id,verified:true,confirm_no_submission:true,pause_reason:'CAPTCHA_REQUIRED'};
 assert.equal((await f.call('worker',confirm)).status,400);
 assert.equal((await f.call('owner',{...confirm,confirm_no_submission:false})).status,400);
 assert.equal((await f.call('owner',confirm)).body.outcome,'HUMAN_RESUME_CONFIRMED');
 assert.equal((await f.call('worker',{action:'heartbeat',...ident})).body.outcome,'HUMAN_RESUME_CONFIRMED');
 assert.equal((await f.call('worker',{action:'begin_human_resume',...ident})).body.launch_started,1);
 assert.equal((await f.call('worker',{action:'begin_human_resume',...ident})).status,409);
 assert.equal((await f.call('worker',{action:'pause_human',...ident,outcome:'LOGIN_REQUIRED'})).status,409);
 assert.equal((await f.call('worker',{action:'finish',...ident,outcome:'CAPTCHA_REQUIRED'})).body.state,'ACTION_REQUIRED');
});
test('expired, cancelled or mismatched human pause cannot resume',async()=>{
 for(const kind of ['expired','stopped','wrong_reason']){
  const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});
  const c=(await f.call('worker',{action:'claim',worker:'test'})).body.task;
  const id={task_id:c.task_id,lease:c.lease};
  await f.call('worker',{action:'begin',...id});await f.call('worker',{action:'pause_human',...id,outcome:'OTP_REQUIRED'});
  if(kind==='expired')f.db.prepare('UPDATE event_application_tasks SET lease_until=0').run();
  if(kind==='stopped')await f.call('owner',{action:'cancel',task_id:c.task_id});
  const r=await f.call('owner',{action:'confirm_human_resume',task_id:c.task_id,verified:true,confirm_no_submission:true,pause_reason:kind==='wrong_reason'?'LOGIN_REQUIRED':'OTP_REQUIRED'});
  assert.equal(r.status,409);
 }
});

// Scope must not consume an independent manual vacancy or weaken the existing lease/freshness fence.
test('continuous-only claim never consumes manual work, even with both queued',async()=>{
 const f=fixture();const manual=await f.call('owner',{action:'enqueue',job:f.job});
 assert.equal((await f.call('worker',{action:'claim',worker:'continuous',origin:'continuous'})).body.task,null);
 assert.equal((await f.call('worker',{action:'claim',worker:'continuous',origin:'invalid'})).status,400);
 await f.call('owner',{action:'set_continuous',enabled:true});
 const second={...f.job,job_key:'official:board:2',event_id:'e2',job_url:f.job.job_url+'2',target_url:f.job.target_url+'2'};
 const q=await f.call('owner',{action:'enqueue',origin:'continuous',job:second});assert.equal(q.status,202);
 const c=(await f.call('worker',{action:'claim',worker:'continuous',origin:'continuous'})).body.task;assert.equal(c.task_id,q.body.task_id);assert.equal(c.origin,'continuous');
 const x={task_id:c.task_id,lease:c.lease};assert.equal((await f.call('worker',{action:'begin',...x})).status,409);
 assert.equal((await f.call('worker',{action:'claim',worker:'other'})).body.task,null);
 assert.equal(f.db.prepare('SELECT state FROM event_application_tasks WHERE task_id=?').get(manual.body.task_id).state,'QUEUED');
 await f.call('worker',{action:'finish',outcome:'JOB_REVERIFICATION_FAILED',...x});
 assert.equal((await f.call('worker',{action:'claim',worker:'manual'})).body.task.task_id,manual.body.task_id);
});

test('parked official task can reverify only after exact owner-authorized continuation',async()=>{
 const f=fixture();const a=await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'fixture'})).body.task;
 const x={task_id:c.task_id,lease:c.lease};const verify={action:'reverify',...x,verified_at:new Date().toISOString()};
 assert.equal((await f.call('worker',verify)).status,409);
 f.env.EVENT_OWNER_URL_BATCH_ENABLED='1';
 const payload=JSON.parse(c.payload);payload.parked_resume=true;payload.owner_authorized_fill=true;
 f.db.prepare("UPDATE event_application_tasks SET payload=? WHERE task_id=?").run(JSON.stringify(payload),c.task_id);
 assert.equal((await f.call('worker',verify)).status,409);
 f.db.prepare("UPDATE event_application_tasks SET resume_lease='original-lease' WHERE task_id=?").run(c.task_id);
 assert.equal((await f.call('worker',verify)).status,200);
 assert.equal((await f.call('worker',{action:'begin',...x})).status,200);
 assert.equal((await f.call('worker',verify)).status,409);
});

test('verified active listing is explicitly labeled, with at most one outstanding vacancy',async()=>{const f=fixture();await f.call('owner',{action:'set_continuous',enabled:true});const a=await f.call('owner',{action:'enqueue',origin:'continuous',job:{...f.job,freshness_basis:'active_listing'}});assert.equal(a.status,202);const b=await f.call('owner',{action:'enqueue',origin:'continuous',job:{...f.job,event_id:'e2',job_key:'official:board:2',job_url:f.job.job_url+'2',target_url:f.job.target_url+'2',freshness_basis:'active_listing'}});assert.equal(b.status,409);const rows=(await f.call('owner')).body.tasks;assert.equal(rows.length,1);assert.equal(JSON.parse(rows[0].payload).freshness_basis,'active_listing');assert.equal((await f.call('owner')).body.continuous.active_listing_supported,true);});

// Configuration errors are a prelaunch block, never an unknown submission or retry.
test('checkpoint configuration failure blocks before begin without resetting history',async()=>{
 const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});
 const c=(await f.call('worker',{action:'claim',worker:'fixture'})).body.task;
 const result=await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'CHECKPOINT_CONFIGURATION_ERROR'});
 assert.equal(result.status,200);assert.equal(result.body.state,'BLOCKED');
 const row=f.db.prepare('SELECT * FROM event_application_tasks WHERE task_id=?').get(c.task_id);
 assert.equal(row.launch_started,0);assert.equal(row.attempt,1);
 assert.equal((await f.call('worker',{action:'claim',worker:'fixture'})).body.task,null);
});
test('configuration classification cannot override a reserved or confirmed submission intent',async()=>{
 for(const state of ['RESERVED','CONFIRMED']){
  const f=fixture();f.db.exec("CREATE TABLE event_submission_intents(task_id TEXT,state TEXT)");
  await f.call('owner',{action:'enqueue',job:f.job});
  const c=(await f.call('worker',{action:'claim',worker:'fixture'})).body.task;
  await f.call('worker',{action:'begin',task_id:c.task_id,lease:c.lease});
  f.db.prepare('INSERT INTO event_submission_intents VALUES (?,?)').run(c.task_id,state);
  const r=await f.call('worker',{action:'finish',task_id:c.task_id,lease:c.lease,outcome:'CHECKPOINT_CONFIGURATION_ERROR'});
  assert.equal(r.body.outcome,state==='CONFIRMED'?'SUBMITTED':'SUBMISSION_UNCERTAIN');
  assert.equal(r.body.state,state==='CONFIRMED'?'BLOCKED':'UNKNOWN_OUTCOME');
 }
});

 test('structured CDP failure after launch does not create unknown outcome',async()=>{const f=fixture();await f.call('owner',{action:'enqueue',job:f.job});const c=(await f.call('worker',{action:'claim',worker:'one'})).body.task;const x={task_id:c.task_id,lease:c.lease};await f.call('worker',{action:'begin',...x});const result=await f.call('worker',{action:'finish',...x,outcome:'CDP_UNAVAILABLE'});assert.equal(result.body.state,'BLOCKED');assert.equal(result.body.outcome,'CDP_UNAVAILABLE');});
