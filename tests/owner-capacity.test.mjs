import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {onRequestGet} from '../functions/api/owner/capacity.js';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE event_continuous_dispatch(state TEXT,created_at INTEGER);
 CREATE TABLE event_application_tasks(origin TEXT,state TEXT,created_at INTEGER);
 CREATE TABLE event_submission_intents(state TEXT,created_at INTEGER);
 CREATE TABLE event_submission_policy(singleton INTEGER,enabled INTEGER,daily_cap INTEGER);
 CREATE TABLE event_automation_control(singleton INTEGER,enabled INTEGER);
 INSERT INTO event_submission_policy VALUES(1,0,5);
 INSERT INTO event_automation_control VALUES(1,1);`);
 const t=Math.floor(Date.now()/1000);
 for(const [table,rows] of [
 ['event_continuous_dispatch',[['finished',t],['blocked',t],['finished',t-90000]]],
 ['event_application_tasks',[['continuous','QUEUED',t],['manual','QUEUED',t],['continuous','UNKNOWN_OUTCOME',t-90000]]],
 ['event_submission_intents',[['CONFIRMED',t],['UNCERTAIN',t],['CONFIRMED',t-90000]]]]){
  for(const row of rows)db.prepare('INSERT INTO '+table+' VALUES('+row.map(()=>'?').join(',')+')').run(...row);
 }
 const env={AUTOMATION_PASSWORD:'fixture',CONTINUOUS_DAILY_RUN_CAP:'5',DB:{prepare:sql=>({bind:(...args)=>({first:async()=>db.prepare(sql).get(...args)})})}};
 return {db,env,call:(key='fixture')=>onRequestGet({env,request:new Request('https://example.test/api/owner/capacity',{headers:{'X-Automation-Password':key}})})};
}
test('counts actual rolling dispatches, intents, confirmed submissions and eligible entries separately',async()=>{
 const f=fixture(),r=await f.call();assert.equal(r.status,200);const x=await r.json();
 assert.equal(x.execution.dispatches_reserved,2);assert.equal(x.execution.remaining_dispatches,3);
 assert.equal(x.execution.dispatches_blocked,1);assert.equal(x.execution.queued,2);
 assert.equal(x.discovery.eligible_new_queue_entries,1);assert.equal(x.discovery.unique_jobs_evaluated,null);
 assert.equal(x.submission.confirmed,1);assert.equal(x.submission.intents_reserved,2);
 assert.equal(x.submission.enabled,false);assert.equal(x.submission.remaining_intents,3);
 assert.equal(x.resource_usage.cost_per_application_usd,null);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM event_continuous_dispatch').get().n,3);
});
test('unauthorized access and missing data fail closed',async()=>{
 const f=fixture();assert.equal((await f.call('bad')).status,401);
 f.db.exec('DROP TABLE event_submission_intents');assert.equal((await f.call()).status,503);
});
test('invalid cap is not shown as usable capacity',async()=>{
 const f=fixture();f.env.CONTINUOUS_DAILY_RUN_CAP='30';const x=await(await f.call()).json();
 assert.equal(x.execution.daily_cap,null);assert.equal(x.execution.remaining_dispatches,null);
});
