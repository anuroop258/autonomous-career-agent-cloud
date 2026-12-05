import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/_middleware.js';
import {onRequestPost,onRequestGet} from '../functions/api/worker/event-runtime.js';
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
