import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {onRequest,statements} from '../functions/api/worker/migration-021.js';
const key='k'.repeat(40), origin='https://autonomous-career-agent-cloud.pages.dev';
const names=['event_continuous_dispatch','event_continuous_single_dispatch','event_continuous_dispatch_recent'];
function fixture({bookmark='00000190-00000000-00005138-96f20c10c2f756e2c3ed2af2492358d8',active=0,existing=[],wake=false,change=false}={}){
 let rows=[...existing],writes=0,read=0;
 const db={
  prepare(sql){return {sql,all:async()=>({success:true,results:rows}),first:async()=>({event_tasks:4,tasks:3,applications:286+(change&&++read>1?1:0),claimed:0,active})}},
  getBookmark:()=>bookmark,
  batch:async queries=>{writes++;assert.deepEqual(queries.map(x=>x.sql),statements);rows=names.map((name,i)=>({name,sql:statements[i].replace('IF NOT EXISTS ','')}));return queries.map(()=>({success:true}));}
 };
 const env={DB:{withSession(mode){assert.equal(mode,'first-primary');return db}},DASHBOARD_API_KEY:key,EVENT_CONTINUOUS_WAKE_ENABLED:wake?'1':'0'};
 return {env,writes:()=>writes};
}
const request=(method='POST',supplied=key,host=origin,body={migration:'021',confirm:'ADD_ONLY'})=>new Request(host+'/api/worker/migration-021',{method,headers:{'X-API-Key':supplied,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
test('fixed SQL matches reviewed migration byte-for-byte',()=>assert.deepEqual(statements,readFileSync(new URL('../migrations/021_continuous_dispatch.sql',import.meta.url),'utf8').split('\n').filter(l=>!l.trim().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean)));
test('authenticated migration records bookmark, preserves counts and is idempotent',async()=>{const f=fixture();const a=await onRequest({request:request(),env:f.env});assert.equal(a.status,200);const result=await a.json();assert.equal(result.verified,true);assert.equal(result.unchanged,true);assert.ok(result.bookmark);assert.equal(f.writes(),1);const b=await onRequest({request:request(),env:f.env});assert.equal((await b.json()).already_applied,true);assert.equal(f.writes(),1);});
test('read-only probe never writes',async()=>{const f=fixture();const a=await onRequest({request:request('GET'),env:f.env});assert.equal((await a.json()).present,0);assert.equal(f.writes(),0);});
test('auth, production origin, no backup, active execution, wake and unexpected partial schema all fail closed',async()=>{for(const [f,req,status] of [[fixture(),request('POST','wrong'),401],[fixture(),request('POST',key,'https://preview.example'),403],[fixture({bookmark:null}),request(),503],[fixture({active:1}),request(),409],[fixture({wake:true}),request(),409],[fixture({existing:[{name:names[0],sql:'CREATE TABLE wrong (x)'}]}),request(),409],[fixture(),request('POST',key,origin,{migration:'021',confirm:'ADD_ONLY',sql:'DROP TABLE tasks'}),400]]){assert.equal((await onRequest({request:req,env:f.env})).status,status);assert.equal(f.writes(),0);}});
test('concurrent data change is not reported as verified migration',async()=>{const f=fixture({change:true});const a=await onRequest({request:request(),env:f.env});assert.equal(a.status,409);assert.equal((await a.json()).verified,false);});
