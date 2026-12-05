import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestGet,onRequestPost,runApify} from '../functions/api/worker/event-runtime.js';
const env={EVENT_PREVIEW_ENABLED:'1',EVENT_OWNER_KEY:'O'.repeat(40),EVENT_WORKER_KEY:'W'.repeat(40),RAILWAY_RUNNER_URL:'https://fixture.up.railway.app',RAILWAY_RUNNER_API_KEY:'R'.repeat(40),APIFY_VALIDATION_ACTOR_ID:'uFv1CFicBraDkLqIs',APIFY_VALIDATION_TOKEN:'fixture',APIFY_RUNNER_BUILD:'0.0.3'};
test('low credits prevent dispatch and queue changes',async t=>{
 let requests=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{requests++;assert.match(url,/users\/me\/limits$/);assert.notEqual(options.method,'POST');return Response.json({data:{limits:{maxMonthlyUsageUsd:5},current:{monthlyUsageUsd:4.95,activeActorJobCount:0}}});});
 const e={...env,DB:{prepare(sql){assert.match(sql,/SELECT COUNT/);return {first:async()=>({n:0})}}}};
 const body={provider:'apify',operation:'fill_only',confirm_fill_only:true,private_bundle:'fixture',bundle_key:'a'.repeat(43)+'='};
 const response=await onRequestPost({env:e,request:new Request('https://example.test/api/worker/event-runtime',{method:'POST',body:JSON.stringify(body)})});
 assert.equal(response.status,409);assert.equal(requests,1);
});
test('start once, poll exact run, report measured charge',async t=>{
 const id='A'.repeat(17),dataset='D'.repeat(17),store='S'.repeat(17);let posts=0,polls=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const u=new URL(url);
  if(options.method==='POST'){posts++;assert.equal(u.searchParams.get('waitForFinish'),'60');assert.equal(u.searchParams.get('maxTotalChargeUsd'),'0.10');return Response.json({data:{id,status:'RUNNING'}});}
  if(u.pathname==='/v2/actor-runs/'+id){polls++;assert.ok(Number(u.searchParams.get('waitForFinish'))<=60);return Response.json({data:{id,status:'SUCCEEDED',defaultDatasetId:dataset,defaultKeyValueStoreId:store,usageTotalUsd:0.014}});}
  if(u.pathname.includes('/datasets/'))return Response.json([{status:'DRY_RUN_READY',applications_submitted:0}]);
  if(u.pathname.includes('/key-value-stores/'))return new Response(null,{status:404});
  throw Error('unexpected');
 });
 const r=await runApify(env,{});const d=await r.json();assert.equal(r.status,200);assert.equal(posts,1);assert.equal(polls,1);assert.equal(d.provider_usage_total_usd,0.014);
});
test('ambiguous poll never starts a second Actor',async t=>{
 let posts=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{if(options.method==='POST'){posts++;return Response.json({data:{id:'A'.repeat(17),status:'RUNNING'}});}throw Error('lost acknowledgement');});
 const r=await runApify(env,{});assert.equal(r.status,502);assert.equal(posts,1);assert.equal((await r.json()).provider_run_id,'A'.repeat(17));
});
test('read-only audit does not wake Railway or dispatch',async t=>{
 const e={...env,DB:{prepare(sql){assert.match(sql,/^SELECT /);return {all:async()=>({success:true,results:[]})}}}};
 t.mock.method(globalThis,'fetch',async(url,o)=>{assert.notEqual(o.method,'POST');assert.ok(url.startsWith('https://api.apify.com/'));return new Response(null,{status:403});});
 const r=await onRequestGet({env:e,request:new Request('https://example.test/api/worker/event-runtime?audit=1')});
 const d=await r.json();assert.equal(r.status,200);assert.equal(d.apify_budget.available,false);assert.equal(d.applications_enabled,false);
});
