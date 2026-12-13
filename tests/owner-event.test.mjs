import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {onRequestGet,onRequestPost} from "../functions/api/owner/event.js";
import {handle} from "../functions/_lib/event_delivery_preview.js";
const owner="owner-secret";
function fixture(){
 const db=new DatabaseSync(":memory:");
 for(const file of ["014_event_delivery_preview","015_event_recovery","016_event_checkpoint_resume","017_event_automation_control","018_event_reverification_health"]) db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({success:true,results:db.prepare(sql).all(...args)}),run:async()=>({success:true,meta:db.prepare(sql).run(...args)})});
 const env={AUTOMATION_PASSWORD:owner,EVENT_OWNER_KEY:"o".repeat(40),EVENT_WORKER_KEY:"w".repeat(40),EVENT_PREVIEW_ENABLED:"1",EVENT_APPROVED_HOSTS:"jobs.example.com",DB:{prepare:sql=>wrap(sql),batch:async xs=>{db.exec("BEGIN");try{const results=[];for(const x of xs)results.push(await x.run());db.exec("COMMIT");return results}catch(e){db.exec("ROLLBACK");throw e}}}};
 const call=(b,k=owner)=>{const request=new Request("https://example.test/api/owner/event",{method:b?"POST":"GET",headers:{"X-Automation-Password":k,"Content-Type":"application/json","Origin":"https://example.test"},body:b?JSON.stringify(b):undefined});return b?onRequestPost({request,env}):onRequestGet({request,env});};
 const worker=b=>handle({env,request:new Request("https://example.test/api/worker/event-preview",{method:"POST",headers:{"X-Event-Key":env.EVENT_WORKER_KEY},body:JSON.stringify(b)})},"worker");
 return {db,env,call,worker};
}
test("owner password protects every event operation and disabled gateway is explicit",async()=>{
 const f=fixture();assert.equal((await f.call(null,"bad")).status,401);
 assert.equal((await f.call({action:"set_continuous",enabled:true},"bad")).status,401);
 f.env.EVENT_PREVIEW_ENABLED="0";assert.equal((await (await f.call()).json()).available,false);
 assert.equal((await f.call({action:"set_continuous",enabled:true})).status,503);
});
test("continuous switch is persistent, independent from worker readiness, stop is explicit",async()=>{
 const f=fixture();assert.equal((await (await f.call()).json()).continuous.enabled,false);
 assert.equal((await f.call({action:"set_continuous",enabled:true})).status,200);
 const c=(await (await f.call()).json()).continuous;assert.equal(c.enabled,true);assert.equal(c.operational,false);
 await f.call({action:"set_continuous",enabled:false});assert.equal((await (await f.call()).json()).continuous.enabled,false);
});
test("manual direct URL locked by default and gated by worker, owner, approved host",async()=>{
 const f=fixture();const b={action:"enqueue_manual",url:"https://jobs.example.com/role?id=1",company:"Fixture",title:"Engineer",profile_platform:"naukri",owner_verified:true};
 assert.equal((await f.call(b)).status,409);f.env.EVENT_ALLOW_OWNER_MANUAL_PREVIEW="1";
 assert.equal((await f.call(b)).status,409);
 await f.worker({action:"service_health",state:"READY",detail:"synthetic ready"});
 assert.equal((await f.call({...b,owner_verified:false})).status,400);
 assert.equal((await f.call({...b,url:"https://bad.example/role"})).status,400);
 assert.equal((await f.call(b)).status,202);
 const r=(await (await f.call()).json()).tasks[0];assert.equal(r.target_url,b.url);assert.equal(r.origin,"manual");assert.equal(r.state,"QUEUED");
 assert.equal(r.payload,undefined);assert.equal(r.lease,undefined);
 await f.call({action:"set_continuous",enabled:false});assert.equal((await (await f.call()).json()).tasks[0].state,"QUEUED");
 assert.equal((await f.call({action:"cancel",task_id:r.task_id})).status,200);
});
test("native and event enablement cannot overlap; no arbitrary worker actions",async()=>{
 const f=fixture();f.env.OWNER_NATIVE_PORTAL_RUNS_ENABLED="1";
 assert.equal((await f.call({action:"set_continuous",enabled:true})).status,409);
 assert.equal((await f.call({action:"claim",worker:"attacker"})).status,400);
});

test("owner receives real aggregate counts and dispatch configuration without exposing reservation identifiers",async()=>{
 const f=fixture();
 for(const file of ["021_continuous_dispatch","022_owner_url_dispatch_scope"])f.db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 const before=await(await f.call()).json();assert.equal(before.dispatch.schema_ready,true);assert.equal(before.dispatch.continuous_ready,false);assert.deepEqual(before.counts,{});
 Object.assign(f.env,{EVENT_CONTINUOUS_WAKE_ENABLED:"1",GH_REPO_OWNER:"anuroop258",GH_REPO_NAME:"autonomous-career-agent-cloud",GH_DISPATCH_TOKEN:"private-fixture",CONTINUOUS_DAILY_RUN_CAP:"3"});
 await f.call({action:"set_continuous",enabled:true});
 for(let i=0;i<105;i++) f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin) VALUES(?,?,?,?,?,?,?,?)").run("t"+i,"j"+i,JSON.stringify({title:"Fixture",company:"Fixture",target_url:"https://jobs.example.com/role"}),"hash","QUEUED",1,1,"continuous");
 f.db.prepare("INSERT INTO event_continuous_dispatch(dispatch_id,state,created_at,updated_at) VALUES(?,?,?,?)").run("secret-reservation","accepted",Math.floor(Date.now()/1000),1);
 const data=await(await f.call()).json();assert.equal(data.tasks.length,100);assert.equal(data.counts.QUEUED,105);assert.equal(data.dispatch.continuous_ready,true);assert.equal(data.dispatch.used_24h,1);assert.equal(data.dispatch.daily_limit,3);assert.deepEqual(data.dispatch.active,{state:"accepted"});assert.ok(!JSON.stringify(data).includes("secret-reservation"));assert.ok(!JSON.stringify(data).includes("private-fixture"));
});

test("one owner start enables discovery and verified submission together; master stop revokes both and cancels queued manual work",async()=>{
 const f=fixture();
 for(const file of ["020_submission_intents","021_continuous_dispatch","022_owner_url_dispatch_scope","023_submission_execution_fence"])f.db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 f.db.exec("CREATE TABLE tasks(status TEXT)");
 const body={action:"start_master",confirm_submit:true,daily_cap:5};
 assert.equal((await f.call(body,"bad")).status,401);
 assert.equal((await f.call(body)).status,409);
 Object.assign(f.env,{EVENT_CONTINUOUS_WAKE_ENABLED:"1",EVENT_AUTO_SUBMIT_ENABLED:"1",GH_REPO_OWNER:"anuroop258",GH_REPO_NAME:"autonomous-career-agent-cloud",GH_DISPATCH_TOKEN:"fixture",CONTINUOUS_DAILY_RUN_CAP:"5"});
 assert.equal((await f.call({...body,confirm_submit:false})).status,400);
 const result=await(await f.call(body)).json();
 assert.equal(result.enabled,true);assert.equal(result.submission_enabled,true);assert.equal(result.daily_cap,5);assert.equal(result.dispatch.status,"idle_or_fenced");
 assert.equal(f.db.prepare("SELECT enabled FROM event_automation_control").get().enabled,1);
 assert.equal(f.db.prepare("SELECT enabled FROM event_submission_policy").get().enabled,1);
 for(const [id,origin,state] of [["manual","manual","QUEUED"],["continuous","continuous","QUEUED"],["running","continuous","CLAIMED"]])
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin) VALUES(?,?,?,?,?,?,?,?)").run(id,id,"{}","hash",state,1,1,origin);
 assert.equal((await f.call({action:"stop_master"})).status,200);
 assert.equal(f.db.prepare("SELECT enabled FROM event_automation_control").get().enabled,0);
 assert.equal(f.db.prepare("SELECT enabled FROM event_submission_policy").get().enabled,0);
 assert.equal(f.db.prepare("SELECT state FROM event_application_tasks WHERE task_id='manual'").get().state,"CANCELLED");
 assert.equal(f.db.prepare("SELECT state FROM event_application_tasks WHERE task_id='continuous'").get().state,"QUEUED");
 assert.equal(f.db.prepare("SELECT stop_requested FROM event_application_tasks WHERE task_id='running'").get().stop_requested,1);
});

test("retained-browser heartbeat is scoped to existing challenged tasks and expires when stale",async()=>{
 const {onRequestPost,readRetainedHealth}=await import("../functions/api/owner/retained-browser-status.js");
 const f=fixture();f.env.RAILWAY_RUNNER_API_KEY="r".repeat(40);
 const id="12345678-1234-1234-1234-123456789abc";
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started) VALUES(?,?,?,?,?,?,?,?,?,?)").run(id,"job","{}","hash","ACTION_REQUIRED",1,1,"continuous","CAPTCHA_REQUIRED",1);
 const data={task_id:id,reason:"CAPTCHA_REQUIRED",verified:true,remaining:28800};
 const call=(b,key=f.env.RAILWAY_RUNNER_API_KEY)=>onRequestPost({env:f.env,request:new Request("https://example.test/api/owner/retained-browser-status",{method:"POST",headers:{Authorization:"Bearer "+key},body:JSON.stringify(b)})});
 assert.equal((await call(data,"bad")).status,401);
 assert.equal((await call({...data,remaining:28801})).status,400);
 assert.equal((await call({...data,reason:"OTP_REQUIRED"})).status,409);
 assert.equal((await call(data)).status,200);
 const db=f.env.DB;
 const row=(await readRetainedHealth(db))[id];assert.equal(row.available,true);
 assert.equal((await readRetainedHealth(db,row.last_seen+181))[id].available,false);
 assert.equal((await call({...data,verified:false})).status,200);
 assert.equal((await readRetainedHealth(db))[id].available,false);
 f.db.prepare("UPDATE event_application_tasks SET state='BLOCKED',outcome='SUBMISSION_UNCERTAIN' WHERE task_id=?").run(id);
 assert.equal((await call(data)).status,409);
 assert.deepEqual(await readRetainedHealth(db),{});
});

test("assistance draft is encrypted, owner-only, bound to challenged attempt and unavailable after expiry",async()=>{
 const {onRequestPost}=await import("../functions/api/owner/assistance-draft.js");
 const f=fixture();f.env.RAILWAY_RUNNER_API_KEY="r".repeat(40);
 const id="12345678-1234-1234-1234-123456789abc",lease="abcdef12-1234-1234-1234-123456789abc";
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started,lease) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,"job","{}","hash","ACTION_REQUIRED",1,1,"continuous","CAPTCHA_REQUIRED",1,lease);
 const fields=[{label:"Full name",kind:"text",value:"Synthetic Candidate"},{label:"Experience",kind:"number",value:"0"}];
 const save={action:"save",task_id:id,lease,reason:"CAPTCHA_REQUIRED",fields},read={action:"read",task_id:id};
 const call=(body,headers={})=>onRequestPost({env:f.env,request:new Request("https://example.test/api/owner/assistance-draft",{method:"POST",headers,body:JSON.stringify(body)})});
 const runner={Authorization:"Bearer "+f.env.RAILWAY_RUNNER_API_KEY},auth={"X-Automation-Password":owner,Origin:"https://example.test"};
 assert.equal((await call(save)).status,401);
 assert.equal((await call(save,auth)).status,403);
 assert.equal((await call({...save,fields:[{label:"Password",kind:"text",value:"forbidden"}]},runner)).status,400);
 assert.equal((await call({...save,lease:id},runner)).status,409);
 assert.equal((await call(save,runner)).status,200);
 const stored=f.db.prepare("SELECT * FROM assistance_drafts").get();assert.ok(!JSON.stringify(stored).includes("Synthetic Candidate"));
 assert.equal((await call(read,runner)).status,403);
 assert.equal((await call(read,{"X-Automation-Password":owner,Origin:"https://evil.test"})).status,401);
 const result=await (await call(read,auth)).json();assert.deepEqual(result.fields,fields);assert.equal(result.available,true);
 assert.ok(!JSON.stringify(await(await f.call()).json()).includes("Synthetic Candidate"));
 f.db.prepare("UPDATE assistance_drafts SET expires_at=0").run();assert.deepEqual(await(await call(read,auth)).json(),{available:false});
 assert.equal((await call(save,runner)).status,200);
 f.db.prepare("UPDATE event_application_tasks SET state='BLOCKED',outcome='SUBMISSION_UNCERTAIN' WHERE task_id=?").run(id);
 assert.deepEqual((await(await call(read,auth)).json()).fields,fields);
 assert.equal((await call(save,runner)).status,409);
 const snapshot={...save,reason:"ATTEMPT_SNAPSHOT",fields:[{label:"Experience",kind:"number",value:"2"}]};
 assert.equal((await call(snapshot,auth)).status,403);
 assert.equal((await call({...snapshot,lease:id},runner)).status,409);
 for(const state of ["BLOCKED","UNKNOWN_OUTCOME","CANCELLED","DRY_RUN_READY"]){
  f.db.prepare("UPDATE event_application_tasks SET state=? WHERE task_id=?").run(state,id);
  assert.equal((await call(snapshot,runner)).status,200);
  assert.deepEqual((await(await call(read,auth)).json()).fields,snapshot.fields);
 }
 f.db.prepare("UPDATE event_application_tasks SET launch_started=0 WHERE task_id=?").run(id);
 assert.equal((await call(snapshot,runner)).status,409);
 f.db.prepare("UPDATE event_application_tasks SET lease='different-attempt' WHERE task_id=?").run(id);
 assert.deepEqual(await(await call(read,auth)).json(),{available:false});
});


test("review-ready applications can store and read the exact attempt draft without exposing it publicly",async()=>{
 const {onRequestPost}=await import("../functions/api/owner/assistance-draft.js");
 const f=fixture();f.env.RAILWAY_RUNNER_API_KEY="r".repeat(40);
 const id="12345678-1234-1234-1234-123456789abc",lease="abcdef12-1234-1234-1234-123456789abc";
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started,lease) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,"job","{}","hash","ACTION_REQUIRED",1,1,"manual","ATS_REVIEW_READY",1,lease);
 const fields=[{label:"Why this role?",kind:"textarea",value:"Synthetic response"}];
 const save={action:"save",task_id:id,lease,reason:"ATS_REVIEW_READY",fields},read={action:"read",task_id:id};
 const call=(body,headers)=>onRequestPost({env:f.env,request:new Request("https://example.test/api/owner/assistance-draft",{method:"POST",headers,body:JSON.stringify(body)})});
 const runner={Authorization:"Bearer "+f.env.RAILWAY_RUNNER_API_KEY},auth={"X-Automation-Password":owner,Origin:"https://example.test"};
 assert.equal((await call(save,runner)).status,200);
 assert.equal((await call(read,runner)).status,403);
 assert.deepEqual((await(await call(read,auth)).json()).fields,fields);
 assert.ok(!JSON.stringify(f.db.prepare("SELECT * FROM assistance_drafts").get()).includes("Synthetic response"));
 f.db.prepare("UPDATE event_application_tasks SET state='DRY_RUN_READY',outcome='READY_TO_SUBMIT' WHERE task_id=?").run(id);
 assert.equal((await call({...save,reason:"READY_TO_SUBMIT"},runner)).status,200);
 assert.deepEqual((await(await call(read,auth)).json()).fields,fields);
 f.db.prepare("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='SUBMISSION_UNCERTAIN' WHERE task_id=?").run(id);
 assert.deepEqual((await(await call(read,auth)).json()).fields,fields);
 f.db.prepare("UPDATE event_application_tasks SET lease='different-attempt' WHERE task_id=?").run(id);
 assert.deepEqual(await(await call(read,auth)).json(),{available:false});
});


test("review-ready retained browser status remains bound to current task outcome",async()=>{
 const {onRequestPost,readRetainedHealth}=await import("../functions/api/owner/retained-browser-status.js");
 const f=fixture();f.env.RAILWAY_RUNNER_API_KEY="r".repeat(40);
 const id="12345678-1234-1234-1234-123456789abc";
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started) VALUES(?,?,?,?,?,?,?,?,?,?)").run(id,"job","{}","hash","ACTION_REQUIRED",1,1,"manual","ATS_REVIEW_READY",1);
 const call=reason=>onRequestPost({env:f.env,request:new Request("https://example.test/api/owner/retained-browser-status",{method:"POST",headers:{Authorization:"Bearer "+f.env.RAILWAY_RUNNER_API_KEY},body:JSON.stringify({task_id:id,reason,verified:true,remaining:28800})})});
 const db=f.env.DB;
 assert.equal((await call("ATS_REVIEW_READY")).status,200);
 assert.equal((await readRetainedHealth(db))[id].available,true);
 f.db.prepare("UPDATE event_application_tasks SET state='DRY_RUN_READY',outcome='READY_TO_SUBMIT' WHERE task_id=?").run(id);
 assert.deepEqual(await readRetainedHealth(db),{});
 assert.equal((await call("READY_TO_SUBMIT")).status,200);
 assert.equal((await readRetainedHealth(db))[id].available,true);
 f.db.prepare("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='SUBMISSION_UNCERTAIN' WHERE task_id=?").run(id);
 assert.deepEqual(await readRetainedHealth(db),{});
 assert.equal((await call("READY_TO_SUBMIT")).status,409);
});

function reviewFixture(state='ACTION_REQUIRED',outcome='ATS_REVIEW_READY'){
 const f=fixture();
 for(const file of ['020_submission_intents','021_continuous_dispatch','022_owner_url_dispatch_scope','023_submission_execution_fence'])f.db.exec(readFileSync(new URL('../migrations/'+file+'.sql',import.meta.url),'utf8'));
 f.db.exec('CREATE TABLE tasks(status TEXT)');
 Object.assign(f.env,{EVENT_OWNER_URL_BATCH_ENABLED:'1',EVENT_AUTO_SUBMIT_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',CONTINUOUS_DAILY_RUN_CAP:'5',RAILWAY_RUNNER_API_KEY:'r'.repeat(40),RAILWAY_RUNNER_URL:'https://autonomous-career-agent-private-data-production.up.railway.app'});
 f.db.exec('UPDATE event_submission_policy SET enabled=1,daily_cap=5');
 f.id='12345678-1234-1234-1234-123456789abc';f.url='https://jobs.ashbyhq.com/fixture/3763c791-a387-4078-9ca4-00cbfbf9b1a6/application';
 f.db.prepare('INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,outcome,created_at,updated_at,origin,attempt,lease,launch_started) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(f.id,'fixture',JSON.stringify({target_url:f.url,job_url:f.url,mode:'dry_run'}),'hash',state,outcome,1,1,'continuous',1,'original-lease',1);
 f.body={action:'resume_parked',task_id:f.id,confirm_no_submission:true,confirm_submit:true};return f;
}
test('owner consent reclaims the same review task without creating a submission permit',async()=>{
 const original=global.fetch;
 try{for(const [state,outcome] of [['ACTION_REQUIRED','ATS_REVIEW_READY'],['DRY_RUN_READY','READY_TO_SUBMIT'],['ACTION_REQUIRED','QUESTION_UNRESOLVED']]){
  const f=reviewFixture(state,outcome);global.fetch=async(url)=>String(url).endsWith('/workspace/parked-status')?Response.json({task_id:f.id,resume_url:f.url}):new Response(null,{status:204});
  assert.equal((await f.call({...f.body,confirm_no_submission:false})).status,400);
  assert.equal((await f.call(f.body)).status,202);
  const row=f.db.prepare('SELECT * FROM event_application_tasks WHERE task_id=?').get(f.id);
  assert.equal(row.state,'QUEUED');assert.equal(row.resume_lease,'original-lease');assert.equal(row.lease,null);assert.equal(row.launch_started,0);assert.equal(JSON.parse(row.payload).owner_authorized_submit,true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM event_submission_intents').get().n,0);
  assert.equal((await f.call(f.body)).status,409);
 }}finally{global.fetch=original}
});
test('review continuation refuses lost or changed tabs and prior intents',async()=>{
 const original=global.fetch;
 try{for(const kind of ['lost','different','intent','stopped','attempts','uncertain']){
  const f=reviewFixture();
  if(kind==='intent')f.db.prepare('INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(f.id,'fixture','identity',1,'original-lease','permit',1,'UNCERTAIN',1);
  if(kind==='stopped')f.db.exec('UPDATE event_application_tasks SET stop_requested=1');
  if(kind==='attempts')f.db.exec('UPDATE event_application_tasks SET attempt=3');
  if(kind==='uncertain')f.db.exec("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='UNKNOWN'");
  global.fetch=async()=>kind==='lost'?Response.json({},{status:409}):Response.json({task_id:f.id,resume_url:kind==='different'?f.url.replace('3763c791','4763c791'):f.url});
  assert.equal((await f.call(f.body)).status,409,kind);assert.notEqual(f.db.prepare('SELECT state FROM event_application_tasks').get().state,'QUEUED');
 }}finally{global.fetch=original}
});


test("dashboard counts retained reviews and distinguishes current saved drafts and confirmed submissions",async()=>{
 const f=fixture();
 const now=Math.floor(Date.now()/1000);
 const ids=["review","challenge","submitted","uncertain"];
 for(const [i,state,outcome] of [[0,"ACTION_REQUIRED","ATS_REVIEW_READY"],[1,"ACTION_REQUIRED","CAPTCHA_REQUIRED"],[2,"BLOCKED","SUBMITTED"],[3,"UNKNOWN_OUTCOME","SUBMISSION_UNCERTAIN"]]){
  f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started,lease) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(ids[i],"job"+i,JSON.stringify({title:"Fixture",company:"Fixture",target_url:"https://jobs.example.com/"+i}),"hash",state,now,now,"continuous",outcome,1,"lease"+i);
 }
 f.db.exec("CREATE TABLE assistance_drafts(task_id TEXT PRIMARY KEY,lease TEXT NOT NULL,saved_at INTEGER,expires_at INTEGER,nonce TEXT,ciphertext TEXT)");
 for(const [id,lease,expiry] of [["review","lease0",now+3600],["challenge","old-lease",now+3600],["submitted","lease2",now+3600],["uncertain","lease3",now+3600]])f.db.prepare("INSERT INTO assistance_drafts VALUES(?,?,?,?,?,?)").run(id,lease,now,expiry,"private-nonce","private-ciphertext");
 const d=await(await f.call()).json();assert.equal(d.available,true);assert.equal(d.counts.DRY_RUN_READY,1);assert.equal(d.counts.ACTION_REQUIRED,1);assert.equal(d.counts.SUBMITTED,1);assert.equal(d.counts.UNKNOWN_OUTCOME,1);
 const byId=Object.fromEntries(d.tasks.map(t=>[t.task_id,t]));assert.equal(byId.review.draft_available,true);assert.equal(byId.challenge.draft_available,false);assert.equal(byId.submitted.draft_available,true);assert.equal(byId.submitted.state,"SUBMITTED");assert.equal(byId.uncertain.draft_available,true);assert.ok(!JSON.stringify(d).includes("private-ciphertext"));
 f.db.prepare("UPDATE assistance_drafts SET expires_at=? WHERE task_id='review'").run(now-1);assert.equal((await(await f.call()).json()).tasks.find(t=>t.task_id==="review").draft_available,false);
});


test("unresolved-question partial form retention and encrypted draft are owner-only",async()=>{
 const f=reviewFixture('ACTION_REQUIRED','QUESTION_UNRESOLVED');
 const lease="abcdef12-1234-1234-1234-123456789abc";
 f.db.prepare("UPDATE event_application_tasks SET lease=? WHERE task_id=?").run(lease,f.id);
 const runner={Authorization:"Bearer "+f.env.RAILWAY_RUNNER_API_KEY};
 const auth={"X-Automation-Password":owner,Origin:"https://example.test"};
 const retained=await import("../functions/api/owner/retained-browser-status.js");
 const drafts=await import("../functions/api/owner/assistance-draft.js");
 const call=(fn,body,headers)=>fn({env:f.env,request:new Request("https://example.test/api/owner/fixture",{method:"POST",headers,body:JSON.stringify(body)})});
 assert.equal((await call(retained.onRequestPost,{task_id:f.id,reason:"QUESTION_UNRESOLVED",verified:true,remaining:3600},runner)).status,200);
 const fields=[{label:"Full name",kind:"text",value:"Synthetic Candidate"}];
 assert.equal((await call(drafts.onRequestPost,{action:"save",task_id:f.id,lease,reason:"QUESTION_UNRESOLVED",fields},runner)).status,200);
 const result=await(await call(drafts.onRequestPost,{action:"read",task_id:f.id},auth)).json();assert.deepEqual(result.fields,fields);
 const task=(await(await f.call()).json()).tasks.find(t=>t.task_id===f.id);assert.equal(task.retained_browser.available,true);assert.equal(task.draft_available,true);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM event_submission_intents").get().n,0);
});

test('uncertain original browser can be inspected without resetting or resuming the application',async t=>{
 const f=reviewFixture('UNKNOWN_OUTCOME','SUBMISSION_UNCERTAIN');
 f.db.prepare('UPDATE event_application_tasks SET stop_requested=1 WHERE task_id=?').run(f.id);
 const before=f.db.prepare('SELECT state,outcome,stop_requested,attempt,lease FROM event_application_tasks WHERE task_id=?').get(f.id);
 const {onRequestPost:beat,readRetainedHealth}=await import('../functions/api/owner/retained-browser-status.js');
 const request=new Request('https://example.test/api/owner/retained-browser-status',{method:'POST',headers:{Authorization:'Bearer '+f.env.RAILWAY_RUNNER_API_KEY},body:JSON.stringify({task_id:f.id,reason:'SUBMISSION_UNCERTAIN',verified:true,remaining:600})});
 assert.equal((await beat({env:f.env,request})).status,200);
 const db=f.env.DB;
 assert.equal((await readRetainedHealth(db))[f.id].available,true);
 t.mock.method(globalThis,'fetch',async()=>{throw Error('uncertain task must never dispatch or request resume')});
 assert.equal((await f.call(f.body)).status,409);
 assert.deepEqual(f.db.prepare('SELECT state,outcome,stop_requested,attempt,lease FROM event_application_tasks WHERE task_id=?').get(f.id),before);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM event_submission_intents').get().n,0);
});


test("fill-only master starts with submission off and preserves the daily cap and uncertainty fence",async()=>{
 const f=fixture();
 for(const file of ["020_submission_intents","021_continuous_dispatch","022_owner_url_dispatch_scope","023_submission_execution_fence"])f.db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 f.db.exec("CREATE TABLE tasks(status TEXT)");
 const body={action:"start_fill_only"};
 const policy=()=>f.db.prepare("SELECT enabled,daily_cap FROM event_submission_policy").get();
 const control=()=>f.db.prepare("SELECT enabled FROM event_automation_control").get().enabled;
 assert.equal((await f.call(body,"bad")).status,401);
 assert.equal((await f.call(body)).status,409);
 Object.assign(f.env,{EVENT_CONTINUOUS_WAKE_ENABLED:"1",EVENT_AUTO_SUBMIT_ENABLED:"0",GH_REPO_OWNER:"anuroop258",GH_REPO_NAME:"autonomous-career-agent-cloud",GH_DISPATCH_TOKEN:"fixture",CONTINUOUS_DAILY_RUN_CAP:"5"});
 assert.equal((await f.call({...body,confirm_submit:true})).status,400);
 f.db.prepare("UPDATE event_submission_policy SET enabled=1,daily_cap=5").run();
 f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,stop_requested) VALUES('unresolved','j','{}','h','UNKNOWN_OUTCOME',1,1,'continuous',0)").run();
 assert.equal((await f.call(body)).status,409);
 assert.equal(control(),0);assert.equal(policy().enabled,1);
 // Keep the uncertain vacancy in the ledger, marked isolated as it would be in production.
 f.db.prepare("UPDATE event_application_tasks SET stop_requested=1 WHERE task_id='unresolved'").run();
 const r=await f.call(body);assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.enabled,true);assert.equal(result.submission_enabled,false);
 assert.equal(control(),1);assert.equal(policy().enabled,0);assert.equal(policy().daily_cap,5);
 assert.equal(f.db.prepare("SELECT state FROM event_application_tasks WHERE task_id='unresolved'").get().state,"UNKNOWN_OUTCOME");
});


test("manual URL creates a distinct attempt without inspecting old application outcomes",async()=>{
 const {queueOwnerUrls}=await import("../functions/_lib/owner_url_batch.js");
 const url="https://job-boards.greenhouse.io/fixture/jobs/123";
 for(const [state,outcome] of [["BLOCKED","JOB_REVERIFICATION_FAILED"],["ACTION_REQUIRED","QUESTION_UNRESOLVED"],["UNKNOWN_OUTCOME","SUBMISSION_UNCERTAIN"],["BLOCKED","SUBMITTED"],["CANCELLED","CANCELLED"]]){
  const f=fixture();
  for(const file of ["020_submission_intents","021_continuous_dispatch","022_owner_url_dispatch_scope","023_submission_execution_fence"])f.db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
  f.db.exec("CREATE TABLE tasks(status TEXT); CREATE TABLE applications(url TEXT,status TEXT)");
  f.env.EVENT_OWNER_URL_BATCH_ENABLED="1";
  const payload={source:"owner_url",target_url:url,job_url:url,owner_authorized_fill:true};
  f.db.prepare("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,origin,outcome,launch_started,attempt,lease_until,lease) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run("fixture","fixture-job",JSON.stringify(payload),"fixture-hash",state,1,1,"manual",outcome,1,3,1,"fixture-lease");
  f.db.prepare("INSERT INTO applications VALUES(?, 'APPLIED')").run(url);
  const response=await queueOwnerUrls(f.env,[url],false);
  assert.equal(response.status,202);
  const data=await response.json();
  assert.equal(data.queued,1);assert.equal(data.results[0].fresh_attempt,true);
  const row=f.db.prepare("SELECT * FROM event_application_tasks WHERE task_id=?").get(data.results[0].task_id);
  assert.equal(row.attempt,0);assert.equal(row.state,"QUEUED");assert.equal(row.lease,null);
  assert.equal(JSON.parse(row.payload).owner_fresh_attempt,true);
  const original=f.db.prepare("SELECT * FROM event_application_tasks WHERE task_id='fixture'").get();
  assert.equal(original.state,state);assert.equal(original.outcome,outcome);assert.equal(original.attempt,3);
  const next=await (await queueOwnerUrls(f.env,[url],false)).json();
  assert.equal(next.queued,1);assert.notEqual(next.results[0].task_id,row.task_id);
 }
});
