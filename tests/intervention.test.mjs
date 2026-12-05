import test from 'node:test';import assert from 'node:assert/strict';
import {onRequestPost} from '../functions/api/owner/intervention.js';
const base='https://autonomous-career-agent-cloud.pages.dev',runner='https://autonomous-career-agent-private-data-production.up.railway.app';
function request(password='fixture-password',task='task-1',origin=base){return new Request(base+'/api/owner/intervention',{method:'POST',headers:{'X-Automation-Password':password,Origin:origin},body:JSON.stringify({task_id:task})});}
function env(paused=true){return {AUTOMATION_PASSWORD:'fixture-password',EVENT_PREVIEW_ENABLED:'1',RAILWAY_RUNNER_API_KEY:'a'.repeat(40),RAILWAY_RUNNER_URL:runner,DB:{prepare(sql){assert.match(sql,/HUMAN_PAUSE/);return {bind(task,now){assert.equal(task,'task-1');assert.ok(now>0);return {first:async()=>paused?{task_id:task}:null}}}}}}}
test('owner receives only exact current paused task ticket',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async(url,o)=>{calls++;assert.equal(url,runner+'/workspace/intervention-ticket');assert.equal(o.redirect,'manual');assert.deepEqual(JSON.parse(o.body),{task_id:'task-1'});return Response.json({url:runner+'/workspace/#'+'x'.repeat(43),expires_in:20,mode:'live_intervention'})});
 const r=await onRequestPost({request:request(),env:env()});assert.equal(r.status,200);assert.equal(calls,1);assert.equal(r.headers.get('Cache-Control'),'no-store, private');
});
test('no ticket for wrong owner, cross origin, or ended pause',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected request')});
 for(const [req,e,status] of [[request('bad'),env(),401],[request('fixture-password','task-1','https://example.net'),env(),403],[request(),env(false),409]])assert.equal((await onRequestPost({request:req,env:e})).status,status);
});
test('reject invalid or foreign ticket from runner',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({url:'https://example.net/workspace/#'+'x'.repeat(43),expires_in:20,mode:'live_intervention'}));
 assert.equal((await onRequestPost({request:request(),env:env()})).status,503);
});
