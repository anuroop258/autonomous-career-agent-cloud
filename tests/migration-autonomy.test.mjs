import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest,statements} from '../functions/api/worker/migration-autonomy.js';
const sql=n=>readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const names=["020_submission_intents.sql","022_owner_url_dispatch_scope.sql","023_submission_execution_fence.sql"];
function split(s){let out=[],buf='';for(const line of s.split('\n')){if(!line.trim()||line.trim().startsWith('--'))continue;buf+=(buf?'\n':'')+line;const t=buf.trim();if((/^CREATE TRIGGER/i.test(t)?/\bEND;$/i.test(t):t.endsWith(';'))){out.push(t.slice(0,-1));buf='';}}assert.equal(buf.trim(),'');return out}
const key='k'.repeat(40), origin='https://autonomous-career-agent-cloud.pages.dev', revision='020-submission-intents+022+023-v1';
const req=(method='POST',body={revision,confirm:'ADD_ONLY'},supplied=key,host=origin)=>new Request(host+'/api/worker/migration-autonomy',{method,headers:{'X-API-Key':supplied,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
function fixture({active=false,wake=false,bookmark='00000190-00000000-00005138-96f20c10c2f756e2c3ed2af2492358d8',race=false,partial=false}={}){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('CREATE TABLE tasks(status TEXT); CREATE TABLE applications(id INTEGER); INSERT INTO applications VALUES(1);');
 for(const n of ['014_event_delivery_preview.sql','015_event_recovery.sql','017_event_automation_control.sql','021_continuous_dispatch.sql'])sqlite.exec(sql(n));
 if(active)sqlite.exec("UPDATE event_automation_control SET enabled=1");
 if(partial)sqlite.exec("ALTER TABLE event_continuous_dispatch ADD COLUMN scope TEXT");
 let writes=0;
 const db={prepare(s){return {s,all:async()=>({success:true,results:sqlite.prepare(s).all()}),first:async()=>sqlite.prepare(s).get()}},
  getBookmark:()=>bookmark,
  async batch(queries){writes++;if(race)sqlite.exec('UPDATE event_automation_control SET enabled=1');sqlite.exec('BEGIN');try{const out=queries.map(q=>{sqlite.prepare(q.s).all();return {success:true}});sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}}
 };
 return {sqlite,env:{DB:{withSession(mode){assert.equal(mode,'first-primary');return db}},DASHBOARD_API_KEY:key,EVENT_CONTINUOUS_WAKE_ENABLED:wake?'1':'0'},writes:()=>writes};
}
const call=async(f,r=req())=>{const res=await onRequest({request:r,env:f.env});return [res.status,await res.json()]};
test('fixed SQL exactly matches existing reviewed migration files',()=>assert.deepEqual(statements,names.flatMap(n=>split(sql(n)))));
test('read-only, migration, real sqlite schema and preserved rows, idempotent retry',async()=>{const f=fixture();const [s,a]=await call(f,req('GET'));assert.equal(s,200);assert.equal(a.state,'absent');assert.equal(f.writes(),0);const [p,b]=await call(f);assert.equal(p,200,JSON.stringify(b));assert.equal(b.verified,true);assert.equal(b.unchanged,true);assert.ok(b.bookmark);assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM applications').get().n,1);assert.equal(f.sqlite.prepare('SELECT enabled FROM event_submission_policy').get().enabled,0);assert.equal((await call(f,req('GET')))[1].state,'verified');assert.equal((await call(f))[1].already_applied,true);assert.equal(f.writes(),1)});
test('authorization, wrong host, unknown SQL, enabled control, flags, partial schema and absent recovery all fail closed',async()=>{for(const [f,r,status] of [[fixture(),req('POST',undefined,'bad'),401],[fixture(),req('POST',undefined,key,'https://example.com'),403],[fixture(),req('POST',{revision,confirm:'ADD_ONLY',sql:'DROP TABLE tasks'}),400],[fixture({active:true}),req(),409],[fixture({wake:true}),req(),409],[fixture({partial:true}),req(),409],[fixture({bookmark:null}),req(),503]]){assert.equal((await call(f,r))[0],status);assert.equal(f.writes(),0)}});
test('race between preflight and atomic batch rolls back all DDL',async()=>{const f=fixture({race:true});assert.equal((await call(f))[0],503);assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='event_submission_intents'").get().n,0);assert.equal(f.sqlite.prepare("PRAGMA table_info(event_continuous_dispatch)").all().some(x=>x.name==='scope'),false)});
