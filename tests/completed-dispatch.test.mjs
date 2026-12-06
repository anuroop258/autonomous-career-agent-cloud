import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {reconcileCompletedDispatch} from '../functions/_lib/completed_dispatch.js';
const id='c953f204-6d73-4ad7-82bd-6caab13767e2';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE event_continuous_dispatch(dispatch_id TEXT,workflow_run_id TEXT,state TEXT,updated_at INTEGER,task_id TEXT,scope TEXT,result TEXT);
 CREATE TABLE event_application_tasks(task_id TEXT,state TEXT,outcome TEXT,stop_requested INTEGER DEFAULT 0);
 CREATE TABLE event_submission_intents(task_id TEXT,state TEXT);
 CREATE TABLE tasks(status TEXT); CREATE TABLE visible_fill_requests(status TEXT);
 INSERT INTO event_application_tasks(task_id,state,outcome) VALUES('task','ACTION_REQUIRED','ATS_REVIEW_READY');
 INSERT INTO event_continuous_dispatch VALUES('${id}','47685133287','blocked',100,'task','manual','review_required');`);
 const env={DB:{prepare:sql=>({bind:(...args)=>({first:async()=>db.prepare(sql).get(...args)||null})})},GH_DISPATCH_TOKEN:'test-fixture',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud'};
 const run={id:47685133287,status:'completed',conclusion:'success',event:'workflow_dispatch',display_title:'Continuous fill '+id,repository:{full_name:env.GH_REPO_OWNER+'/'+env.GH_REPO_NAME}};
 const fetcher=async()=>Response.json(run);
 return {db,env,run,fetcher,state:()=>db.prepare('SELECT state,result FROM event_continuous_dispatch').get()};
}
test('successful terminal workflow recovers its lost callback once without touching the application',async()=>{
 const f=fixture();assert.equal(await reconcileCompletedDispatch(f.env,f.fetcher,1000),true);
 assert.equal(f.state().state,'finished');assert.equal(f.state().result,'verified_terminal_callback_recovered');
 assert.equal(f.db.prepare('SELECT state FROM event_application_tasks').get().state,'ACTION_REQUIRED');
 assert.equal(await reconcileCompletedDispatch(f.env,()=>{throw Error('unexpected remote call');},1000),false);
});
test('any intent, including unarmed and confirmed, preserves its fence',async()=>{
 for(const state of ['RESERVED','UNCERTAIN','CONFIRMED']){const f=fixture();f.db.prepare('INSERT INTO event_submission_intents VALUES(?,?)').run('task',state);
  assert.equal(await reconcileCompletedDispatch(f.env,()=>{throw Error('must not fetch');},1000),false);assert.equal(f.state().state,'blocked');}
});
test('unknown, cancelled, timed-out and submission-uncertain tasks cannot be released',async()=>{
 for(const [state,outcome] of [['UNKNOWN_OUTCOME','UNKNOWN'],['BLOCKED','SUBMISSION_UNCERTAIN'],['BLOCKED','TIMEOUT'],['CANCELLED','CANCELLED']]){
  const f=fixture();f.db.prepare('UPDATE event_application_tasks SET state=?,outcome=?').run(state,outcome);
  assert.equal(await reconcileCompletedDispatch(f.env,f.fetcher,1000),false);assert.equal(f.state().state,'blocked');}
});
test('active task, visible workspace and native execution prevent reconciliation',async()=>{
 for(const sql of ["INSERT INTO event_application_tasks(task_id,state,outcome) VALUES('other','CLAIMED',NULL)","INSERT INTO event_application_tasks(task_id,state,outcome) VALUES('other','UNKNOWN_OUTCOME','UNKNOWN')","INSERT INTO tasks VALUES('running')","INSERT INTO visible_fill_requests VALUES('executing')"]){
  const f=fixture();f.db.exec(sql);assert.equal(await reconcileCompletedDispatch(f.env,f.fetcher,1000),false);assert.equal(f.state().state,'blocked');}
});
test('failed, still-running, mismatched and unavailable workflow evidence fails closed',async()=>{
 for(const change of [{status:'in_progress'},{conclusion:'failure'},{id:1},{event:'push'},{display_title:'other'},{repository:{full_name:'other/repo'}}]){
  const f=fixture();Object.assign(f.run,change);assert.equal(await reconcileCompletedDispatch(f.env,f.fetcher,1000),false);assert.equal(f.state().state,'blocked');}
 const f=fixture();assert.equal(await reconcileCompletedDispatch(f.env,async()=>new Response('',{status:503}),1000),false);assert.equal(f.state().state,'blocked');
});
test('fresh dispatches and uncorrelated continuous jobs remain untouched',async()=>{
 for(const sql of ["UPDATE event_continuous_dispatch SET updated_at=999","UPDATE event_continuous_dispatch SET scope='continuous',task_id=NULL"]){const f=fixture();f.db.exec(sql);assert.equal(await reconcileCompletedDispatch(f.env,f.fetcher,1000),false);assert.equal(f.state().state,'blocked');}
});
test('new intent or dispatch mutation during metadata lookup defeats the final CAS',async()=>{
 for(const sql of ["INSERT INTO event_submission_intents VALUES('task','RESERVED')","UPDATE event_continuous_dispatch SET updated_at=101"]){const f=fixture();assert.equal(await reconcileCompletedDispatch(f.env,async()=>{f.db.exec(sql);return Response.json(f.run);},1000),false);assert.equal(f.state().state,'blocked');}
});
