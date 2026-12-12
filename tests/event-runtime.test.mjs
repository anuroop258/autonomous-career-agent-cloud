import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/_middleware.js';
import {onRequestPost,onRequestGet,requeueReviewedPreview} from '../functions/api/worker/event-runtime.js';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const env=()=>({EVENT_PREVIEW_ENABLED:'1',EVENT_OWNER_KEY:'O'.repeat(40),EVENT_WORKER_KEY:'W'.repeat(40),DASHBOARD_API_KEY:'root-control',RAILWAY_RUNNER_URL:'https://fixture.up.railway.app',RAILWAY_RUNNER_API_KEY:'R'.repeat(40),DB:{prepare(){throw Error('not expected')}}});
test('independent worker key grants only the original event lease route',async()=>{
 const e=env();let calls=0;
 const run=(path,headers)=>onRequest({env:e,request:new Request('https://site.example'+path,{method:'POST',headers}),next:()=>{calls++;return Response.json({ok:true})}});
 assert.equal((await run('/api/worker/event-preview',{'X-Event-Key':e.EVENT_WORKER_KEY})).status,200);
 assert.equal((await run('/api/worker/event-preview',{'X-Event-Key':e.EVENT_OWNER_KEY,'X-API-Key':'root-control'})).status,401);
 assert.equal((await run('/api/worker/event-runtime',{'X-Event-Key':e.EVENT_WORKER_KEY})).status,401);
 assert.equal((await run('/api/worker/report',{'X-Event-Key':e.EVENT_WORKER_KEY})).status,401);
 assert.equal(calls,1);
});
test('submission packets and arbitrary extra fields never reach the provider',async(t)=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected')});
 const e=env();
 for(const body of [{operation:'submit'},{operation:'fill_only',confirm_fill_only:true,private_bundle:'x',bundle_key:'a'.repeat(43)+'=',candidate:null,submit:true}]){
  const response=await onRequestPost({env:e,request:new Request('https://site.example/api/worker/event-runtime',{method:'POST',body:JSON.stringify(body)})});
  assert.equal(response.status,400);
 }
 assert.equal(calls,0);
});
test('owner and worker credentials must be distinct before accepting private state',async()=>{
 const e=env();e.EVENT_OWNER_KEY=e.EVENT_WORKER_KEY;
 const r=await onRequestPost({env:e,request:new Request('https://site.example/api/worker/event-runtime',{method:'POST',body:'{}'})});
 assert.equal(r.status,503);
});
test('an uncertain or previously launched task cannot be automatically restarted',async(t)=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected execution')});
 for(const previous of [{state:'UNKNOWN_OUTCOME',launch_started:1,outcome:'LEASE_EXPIRED'},{state:'BLOCKED',launch_started:1,outcome:'JOB_REVERIFICATION_FAILED'},{state:'BLOCKED',launch_started:0,outcome:'SUBMISSION_UNCERTAIN'}]){
  const e=env();e.DB={prepare(sql){return {bind(){return this},async first(){return sql.includes('WHERE job_key=')?{...previous,attempt:1,task_id:'existing',payload:'{}'}:{n:0}}}}};
  const body={operation:'fill_only',confirm_fill_only:true,private_bundle:'encrypted-fixture',bundle_key:'a'.repeat(43)+'=',candidate:{job_key:'fixture'}};
  const r=await onRequestPost({env:e,request:new Request('https://site.example/api/worker/event-runtime',{method:'POST',body:JSON.stringify(body)})});
  assert.equal(r.status,409);
 }
 assert.equal(calls,0);
});
test('a fenced outcome blocks Apify as well as Railway before credentials or state are transmitted',async(t)=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected provider request')});
 const e={...env(),APIFY_VALIDATION_ACTOR_ID:'uFv1CFicBraDkLqIs',APIFY_VALIDATION_TOKEN:'private-fixture-token',APIFY_RUNNER_BUILD:'0.0.3'};
 e.DB={prepare(sql){return {async first(){return {n:sql.includes("state='UNKNOWN_OUTCOME'")?1:0}}}}};
 for(const provider of ['railway','apify']){
  const body={provider,operation:'fill_only',confirm_fill_only:true,private_bundle:'encrypted-fixture',bundle_key:'a'.repeat(43)+'='};
  const r=await onRequestPost({env:e,request:new Request('https://site.example/api/worker/event-runtime',{method:'POST',body:JSON.stringify(body)})});
  assert.equal(r.status,409);
 }
 assert.equal(calls,0);
});

test('Railway visible workspace is not rejected simply because Apify is configured',async(t)=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected execution')});
 const e={...env(),APIFY_VALIDATION_TOKEN:'private-fixture-token',APIFY_VALIDATION_ACTOR_ID:'uFv1CFicBraDkLqIs',APIFY_RUNNER_BUILD:'0.0.3'};
 // Deliberately stop on the existing active-lane fence after validating provider scope.
 e.DB={prepare(){return {async first(){return {n:1}}}}};
 const body={provider:'railway',workspace_id:'a'.repeat(32),operation:'fill_only',confirm_fill_only:true,private_bundle:'encrypted-fixture',bundle_key:'a'.repeat(43)+'='};
 const call=body=>onRequestPost({env:e,request:new Request('https://site.example/api/worker/event-runtime',{method:'POST',body:JSON.stringify(body)})});
 const response=await call(body);
 assert.equal(response.status,409);
 assert.match((await response.json()).detail,/Legacy native lane/);
 assert.equal((await call({...body,provider:'apify'})).status,400);
 assert.equal((await call({...body,workspace_id:'invalid'})).status,400);
 assert.equal(calls,0);
});

test('selection preflight reads existing event identities without provider execution or writes',async(t)=>{
 const e=env(), prior=[{job_key:'lever:fixture',job_url:'https://jobs.lever.co/example/123',target_url:'https://jobs.lever.co/example/123/apply'}];
 let calls=0;
 t.mock.method(globalThis,'fetch',async(url)=>{calls++;assert.equal(url,'https://fixture.up.railway.app/health');return Response.json({mode:'bounded_fill_only',engine_present:true,applications_enabled:false})});
 e.DB={prepare(sql){assert.match(sql,/^SELECT /);return {first:async()=>sql.includes('SUM(')?{queued:0,claimed:0}:{n:0},all:async()=>({success:true,results:prior})}}};
 const result=await onRequestGet({env:e,request:new Request('https://site.example/api/worker/event-runtime?selection=1')});
 assert.equal(result.status,200);assert.deepEqual((await result.json()).selection_exclusions,prior);assert.equal(calls,1);
});

function reviewFixture(){
 const db=new DatabaseSync(':memory:');
 for(const m of ['014_event_delivery_preview','015_event_recovery','016_event_checkpoint_resume','017_event_automation_control','018_event_reverification_health','020_submission_intents','021_continuous_dispatch','022_owner_url_dispatch_scope','023_submission_execution_fence'])db.exec(readFileSync(new URL('../migrations/'+m+'.sql',import.meta.url),'utf8'));
 db.exec("CREATE TABLE tasks(status TEXT);CREATE TABLE visible_fill_targets(workspace_id TEXT PRIMARY KEY,job_url TEXT NOT NULL)");
 const url='https://jobs.ashbyhq.com/example/4eccaf98-ba19-42ea-b040-e0976d4dadfe';
 const now=new Date().toISOString();
 const candidate={schema_version:1,source:'official',event_id:'e',job_key:'job-1',title:'Engineer',company:'Fixture',job_url:url,target_url:url+'/application',profile_platform:'naukri',first_seen_at:now,verified_at:now,eligible:true,verified:true};
 const old={...candidate,mode:'dry_run'};
 db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,attempt,launch_started,outcome,lease) VALUES('original',?,?,?,'ACTION_REQUIRED',1,1,'manual',1,1,'ATS_REVIEW_READY','old-lease')").run(candidate.job_key,JSON.stringify(old),'old-hash');
 const workspace='a'.repeat(32);
 db.prepare("INSERT INTO visible_fill_requests VALUES(?,'executing',1)").run(workspace);
 db.prepare("INSERT INTO visible_fill_targets VALUES(?,?)").run(workspace,url);
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),first:async()=>db.prepare(sql).get(...args)||null});
 const e={...env(),EVENT_APPROVED_HOSTS:'jobs.ashbyhq.com',DB:{prepare:sql=>wrap(sql)}};
 const previous=()=>db.prepare("SELECT * FROM event_application_tasks WHERE task_id='original'").get();
 const run=(options={})=>requeueReviewedPreview(e,options.previous||previous(),options.candidate||candidate,options.workspace===undefined?workspace:options.workspace,options.target===undefined?url:options.target,options.history||{success:true,results:[]});
 return {db,candidate,url,workspace,previous,run};
}
test('explicit exact fill-only preview reuses completed review in the same ledger row',async()=>{
 const f=reviewFixture();
 assert.equal(await f.run(),true);
 const row=f.previous();
 assert.equal(row.state,'QUEUED');assert.equal(row.task_id,'original');assert.equal(row.attempt,1);assert.equal(row.lease,null);
 assert.equal(JSON.parse(row.payload).mode,'dry_run');
 assert.equal(JSON.parse(row.payload).owner_authorized_submit,undefined);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM event_application_tasks').get().n,1);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_attempt_history WHERE task_id='original'").get().n,1);
 assert.equal(await f.run(),false);
});
test('review retry refuses unrelated, expired, unsafe, non-explicit or already applied tasks',async()=>{
 for(const outcome of ['SUBMISSION_UNCERTAIN','CAPTCHA_REQUIRED','ATS_REVIEW_REQUIRED','ALREADY_APPLIED']){
  const f=reviewFixture();f.db.prepare("UPDATE event_application_tasks SET outcome=? WHERE task_id='original'").run(outcome);assert.equal(await f.run(),false);
 }
 const f=reviewFixture();
 assert.equal(await f.run({workspace:null}),false);
 assert.equal(await f.run({target:'https://jobs.ashbyhq.com/other/4eccaf98-ba19-42ea-b040-e0976d4dadfe'}),false);
 assert.equal(await f.run({history:{success:true,results:[{url:f.url,status:'APPLIED'}]}}),false);
 f.db.exec("UPDATE visible_fill_requests SET status='completed'");assert.equal(await f.run(),false);
 const g=reviewFixture();g.db.exec("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES('original','job-1','ashby:example:1',1,'old-lease','permit',1,'RESERVED',1)");assert.equal(await g.run(),false);
 const h=reviewFixture();h.db.exec("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin) VALUES('other','other','{}','hash','QUEUED',1,1,'continuous')");assert.equal(await h.run(),false);
});

test('scoped poll reads one original dispatch and never invokes another browser',async(t)=>{
 const dispatch='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',run='123';
 const e=env();let allowed=true,reads=0;
 e.DB={prepare(sql){return {bind(...args){assert.deepEqual(args,[dispatch,run]);return this},async first(){return allowed?{dispatch_id:dispatch}:null}}}};
 t.mock.method(globalThis,'fetch',async(url,options)=>{assert.equal(url,'https://fixture.up.railway.app/execute-result/'+dispatch);assert.notEqual(options.method,'POST');reads++;return reads===1?Response.json({status:'RUNNING'},{status:202}):Response.json({status:'BLOCKED',outcome:'CDP_UNAVAILABLE',applications_submitted:0,dispatch_submission_enabled:true,private_bundle:'encrypted-fixture'})});
 const poll=()=>onRequestGet({env:e,request:new Request('https://site.example/api/worker/event-runtime?dispatch_id='+dispatch+'&workflow_run_id='+run)});
 assert.equal((await poll()).status,202);
 const completed=await poll();assert.equal(completed.status,200);const value=await completed.json();assert.equal(value.outcome,'CDP_UNAVAILABLE');assert.equal(value.private_bundle,'encrypted-fixture');
 allowed=false;assert.equal((await poll()).status,409);assert.equal(reads,2);
});


test('scoped failure evidence survives dispatch finish without changing task or granting submission',async(t)=>{
 const f=reviewFixture(),db=f.db;
 const dispatch='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',run='123';
 const task='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 db.prepare("UPDATE event_application_tasks SET task_id=?,state='ACTION_REQUIRED',outcome='QUESTION_UNRESOLVED' WHERE task_id='original'").run(task);
 db.prepare("INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at,workflow_run_id,scope,task_id) VALUES(?,'invoking',1,1,?,'manual',?)").run(dispatch,run,task);
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),first:async()=>db.prepare(sql).get(...args)||null,run:async()=>({success:true,meta:db.prepare(sql).run(...args)})});
 const e={...env(),DB:{prepare:sql=>wrap(sql)}};
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url,'https://fixture.up.railway.app/execute-result/'+dispatch);
  assert.notEqual(options.method,'POST');
  return Response.json({task_id:task,status:'ACTION_REQUIRED',outcome:'QUESTION_UNRESOLVED',applications_submitted:0,dispatch_submission_enabled:true,
   worker_stage:'question_fill',failure_reason:'TIMEOUT_AT_QUESTION_FILL',field_failure:{field_label:'Country code',control_type:'combobox',source_file:'src/application/common/ai_form_engine.py',source_function:'fill_safe_fields',source_line:4171,error_type:'TimeoutError',answer:'private fixture'},engine_trace:{frames:[{file:'src/application/ats/state.py',line:76}]}})
 });
 const response=await onRequestGet({env:e,request:new Request('https://site.example/api/worker/event-runtime?dispatch_id='+dispatch+'&workflow_run_id='+run)});
 assert.equal(response.status,200);
 const diag=(await response.json()).field_failure;
 assert.equal(diag.field_label,'Country code');assert.equal(diag.answer,undefined);
 const before=JSON.parse(db.prepare("SELECT result FROM event_continuous_dispatch WHERE dispatch_id=?").get(dispatch).result);
 assert.equal(before.failure_diagnostic.failure_reason,'TIMEOUT_AT_QUESTION_FILL');
 const {handle}=await import('../functions/_lib/continuous_dispatch.js');
 const finish=await handle({env:e,request:new Request('https://site.example/api',{method:'POST',body:JSON.stringify({action:'finish',dispatch_id:dispatch,workflow_run_id:run,result:'blocked'})})},'worker');
 assert.equal(finish.status,200);
 const after=JSON.parse(db.prepare("SELECT result FROM event_continuous_dispatch WHERE dispatch_id=?").get(dispatch).result);
 assert.equal(after.ack,'review_required');assert.deepEqual(after.failure_diagnostic,before.failure_diagnostic);
 assert.equal(db.prepare("SELECT outcome FROM event_application_tasks WHERE task_id=?").get(task).outcome,'QUESTION_UNRESOLVED');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM event_submission_intents').get().n,0);
 db.close();
});
