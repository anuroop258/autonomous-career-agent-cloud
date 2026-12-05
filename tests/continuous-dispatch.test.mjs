import test from 'node:test';
import assert from 'node:assert/strict';
import {configured,wake,handle} from '../functions/_lib/continuous_dispatch.js';
const env={DB:{},EVENT_PREVIEW_ENABLED:'1',EVENT_CONTINUOUS_WAKE_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',EVENT_OWNER_KEY:'a'.repeat(32)};
test('requires explicit wake flag, correct repo, disabled legacy lane and bounded cap',()=>{assert.equal(configured(env),true);for(const v of [{EVENT_CONTINUOUS_WAKE_ENABLED:''},{OWNER_NATIVE_PORTAL_RUNS_ENABLED:'1'},{GH_REPO_NAME:'other'},{CONTINUOUS_DAILY_RUN_CAP:'6'}])assert.equal(configured({...env,...v}),false);});
test('no reserved work means no remote dispatch',async()=>{const result=await wake({...env,DB:{prepare:()=>({bind:()=>({first:async()=>null})})}},()=>{throw Error('must not call')});assert.deepEqual(await result.json(),{status:'idle_or_fenced'});});
test('owner wake rejects wrong secret',async()=>{const r=await handle({env,request:new Request('https://test/api',{method:'POST',body:'{"action":"wake"}'})},'owner');assert.equal(r.status,401);});
test('network acknowledgement loss blocks rather than dispatches again',async()=>{const writes=[];let calls=0;const db={prepare:s=>({bind:(...a)=>({first:async()=>({dispatch_id:a[0]}),run:async()=>writes.push({s,a})})})};const r=await wake({...env,DB:db},async()=>{calls++;throw Error('timeout')});assert.equal(r.status,502);assert.equal(calls,1);assert.equal(writes[0].a[0] instanceof Number,false);assert.ok(writes[0].s.includes("state='blocked'"));});
