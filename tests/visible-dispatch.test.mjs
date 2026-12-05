import test from 'node:test';import assert from 'node:assert/strict';import {onRequestPost,dispatchVisible} from '../functions/api/owner/visible-fill-dispatch.js';
test('diagnostic dispatch is explicit and never follows redirects',async()=>{const original=globalThis.fetch;let calls=0;try{globalThis.fetch=async(url,opts)=>{calls++;assert.equal(opts.redirect,'manual');assert.equal(JSON.parse(opts.body).inputs.diagnostic_only,'true');return new Response(null,{status:204})};const r=await dispatchVisible({GH_DISPATCH_TOKEN:'fixture'},'d1a60000000000000000000000000001',true);assert.equal(r.status,204);assert.equal(calls,1)}finally{globalThis.fetch=original}});
test('real dispatch uses explicit false and manual redirect',async()=>{const original=globalThis.fetch;try{globalThis.fetch=async(url,opts)=>{assert.equal(opts.redirect,'manual');assert.equal(JSON.parse(opts.body).inputs.diagnostic_only,'false');return new Response(null,{status:302})};assert.equal((await dispatchVisible({GH_DISPATCH_TOKEN:'fixture'},'a'.repeat(32))).status,302)}finally{globalThis.fetch=original}});
test('wrong key denied before any mutation',async()=>{const r=await onRequestPost({request:new Request('https://example.com',{method:'POST',headers:{Authorization:'Bearer wrong'},body:'{}'}),env:{RAILWAY_RUNNER_API_KEY:'a'.repeat(40)}});assert.equal(r.status,401)});

test('quarantined Ashby application URL stops before browser availability or dispatch',async t=>{
 const ai='https://jobs.ashbyhq.com/aiprise/41af4efa-a550-484e-afde-a9f5f3807eca';let remote=0;
 t.mock.method(globalThis,'fetch',async()=>{remote++;throw Error('unexpected remote request')});
 const key='a'.repeat(40);
 const env={EVENT_PREVIEW_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',RAILWAY_RUNNER_URL:'https://autonomous-career-agent-private-data-production.up.railway.app',RAILWAY_RUNNER_API_KEY:key,DB:{prepare(sql){return {first:async()=>sql.startsWith('SELECT enabled')?{enabled:0}:{n:0},all:async()=>({success:true,results:[{payload:JSON.stringify({job_url:ai,target_url:ai})}]})}}}};
 const r=await onRequestPost({env,request:new Request('https://fixture.test',{method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify({workspace_id:'a'.repeat(32),job_url:ai+'/application'})})});
 assert.equal(r.status,409);assert.equal((await r.json()).code,'SUBMISSION_UNCERTAIN');assert.equal(remote,0);
});
