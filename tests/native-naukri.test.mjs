import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {schema,reserveRunSql,reserveIntentSql,jobIdentity,marker,nativeCallback} from '../functions/_lib/native_naukri.js';
const task='12345678-1234-1234-1234-123456789abc',other='22345678-1234-1234-1234-123456789abc';
const stamp='2026-12-07T00:00:00Z',url='https://www.naukri.com/job-listings-ai-engineer-123456789012';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE tasks(task_id TEXT PRIMARY KEY,portal TEXT,max_jobs INTEGER,status TEXT,requested_at TEXT,updated_at TEXT,stop_requested INTEGER DEFAULT 0,error TEXT,log_tail TEXT);
 CREATE TABLE task_details(task_id TEXT,job_ref TEXT);
 CREATE TABLE event_application_tasks(state TEXT,stop_requested INTEGER);
 CREATE TABLE event_continuous_dispatch(state TEXT);
 CREATE TABLE visible_fill_requests(status TEXT);
 CREATE TABLE private_portal_sessions(portal TEXT);`);
 db.exec(schema);db.exec("INSERT INTO private_portal_sessions VALUES('naukri')");
 const reserve=(id=task,max=2)=>db.prepare(reserveRunSql).run(id,max,stamp,stamp).changes;
 const activate=(id=task)=>{db.prepare("INSERT INTO task_details VALUES(?,?)").run(id,marker);db.prepare("UPDATE tasks SET status='running' WHERE task_id=?").run(id)};
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),first:async()=>db.prepare(sql).get(...args)||null});
 const call=async(action,fields={})=>(await nativeCallback({DB:{prepare:sql=>wrap(sql)}},{task_id:task,action,...fields})).json();
 return {db,reserve,activate,call};
}
test('exact Naukri vacancy identity; reject lookalike hosts and unrelated paths',()=>{
 assert.equal(jobIdentity(url),'naukri:123456789012');
 assert.equal(jobIdentity(url+'?src=search'),'naukri:123456789012');
 for(const u of ['https://naukri.com.evil.test/job-listings-a-12345678','https://evil.test/job-listings-a-12345678','http://naukri.com/job-listings-a-12345678','https://naukri.com/search','https://naukri.com:444/job-listings-a-12345678'])assert.equal(jobIdentity(u),null);
});
test('shared reservation blocks overlap with ATS, visible and native workers',()=>{
 for(const [table,insert] of [['event_application_tasks',"INSERT INTO event_application_tasks VALUES('CLAIMED',0)"],['event_continuous_dispatch',"INSERT INTO event_continuous_dispatch VALUES('invoking')"],['visible_fill_requests',"INSERT INTO visible_fill_requests VALUES('executing')"]]){
 const f=fixture();f.db.exec(insert);assert.equal(f.reserve(),0,table);
 }
 const f=fixture();assert.equal(f.reserve(),1);assert.equal(f.reserve(other),0);
});
test('missing saved session blocks native execution',()=>{
 const f=fixture();f.db.exec('DELETE FROM private_portal_sessions');assert.equal(f.reserve(),0);
});
test('durable vacancy reservation blocks repeats and enforces cap',async()=>{
 const f=fixture();assert.equal(f.reserve(task,1),1);f.activate();
 assert.deepEqual(await f.call('reserve',{url}),{authorized:true});
 assert.deepEqual(await f.call('reserve',{url:url+'?src=other'}),{authorized:false});
 assert.deepEqual(await f.call('reserve',{url:'https://www.naukri.com/job-listings-other-222222222222'}),{authorized:false});
 assert.equal((await f.call('receipt',{url,receipt_sha256:'a'.repeat(64)})).state,'CONFIRMED');
 assert.equal((await f.call('receipt',{url,receipt_sha256:'a'.repeat(64)})).state,'CONFIRMED');
 assert.equal((await f.call('check')).confirmed,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM native_naukri_intents').get().n,1);
});
test('stop and uncertain records never permit another Apply for same vacancy',async()=>{
 const f=fixture();f.reserve();f.activate();
 assert.equal((await f.call('reserve',{url})).authorized,true);
 assert.equal((await f.call('uncertain',{url})).state,'UNCERTAIN');
 assert.equal((await f.call('reserve',{url})).authorized,false);
 f.db.exec("UPDATE tasks SET stop_requested=1");
 assert.equal((await f.call('check')).allowed,false);
 assert.equal((await f.call('reserve',{url:'https://www.naukri.com/job-listings-other-222222222222'})).authorized,false);
});
test('manual pause requires explicit durable owner acknowledgement',async()=>{
 const f=fixture();f.reserve();f.activate();
 assert.equal((await f.call('pause',{reason:'LOGIN_REQUIRED'})).paused,true);
 assert.equal((await f.call('check')).resume,false);
 assert.equal((await f.call('resume_consumed',{reason:'LOGIN_REQUIRED'})).resumed,false);
 f.db.exec("UPDATE tasks SET error='NATIVE_RESUME:LOGIN_REQUIRED'");
 assert.equal((await f.call('check')).resume,true);
 assert.equal((await f.call('resume_consumed',{reason:'LOGIN_REQUIRED'})).resumed,true);
 assert.equal((await f.call('check')).resume,false);
});

test('native progress reports only stage and bounded counters without private content',async()=>{
 const f=fixture();f.reserve();f.activate();
 const fields={stage:'matching',reason:null,discovered:12,search_pages:1,inspected:3,eligible:1,attempted:0,applications_submitted:0,skipped:2,preclick_errors:0};
 assert.deepEqual(await f.call('progress',fields),{recorded:true});
 const saved=f.db.prepare('SELECT log_tail FROM tasks').get().log_tail;
 assert.match(saved,/stage=matching; discovered=12/);
 assert.match(saved,/inspected=3; eligible=1/);
 await f.call('progress',{...fields,reason:'private form data'});
 assert.equal(f.db.prepare('SELECT log_tail FROM tasks').get().log_tail,saved);
 await f.call('progress',{...fields,discovered:-1});
 assert.equal(f.db.prepare('SELECT log_tail FROM tasks').get().log_tail,saved);
 f.db.exec("UPDATE tasks SET stop_requested=1");
 assert.deepEqual(await f.call('progress',fields),{recorded:false});
});
