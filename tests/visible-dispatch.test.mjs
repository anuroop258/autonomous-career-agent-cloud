import test from 'node:test';import assert from 'node:assert/strict';import {onRequestPost,dispatchVisible} from '../functions/api/owner/visible-fill-dispatch.js';
test('diagnostic dispatch is explicit and never follows redirects',async()=>{const original=globalThis.fetch;let calls=0;try{globalThis.fetch=async(url,opts)=>{calls++;assert.equal(opts.redirect,'manual');assert.equal(JSON.parse(opts.body).inputs.diagnostic_only,'true');return new Response(null,{status:204})};const r=await dispatchVisible({GH_DISPATCH_TOKEN:'fixture'},'d1a60000000000000000000000000001',true);assert.equal(r.status,204);assert.equal(calls,1)}finally{globalThis.fetch=original}});
test('real dispatch uses explicit false and manual redirect',async()=>{const original=globalThis.fetch;try{globalThis.fetch=async(url,opts)=>{assert.equal(opts.redirect,'manual');assert.equal(JSON.parse(opts.body).inputs.diagnostic_only,'false');return new Response(null,{status:302})};assert.equal((await dispatchVisible({GH_DISPATCH_TOKEN:'fixture'},'a'.repeat(32))).status,302)}finally{globalThis.fetch=original}});
test('wrong key denied before any mutation',async()=>{const r=await onRequestPost({request:new Request('https://example.com',{method:'POST',headers:{Authorization:'Bearer wrong'},body:'{}'}),env:{RAILWAY_RUNNER_API_KEY:'a'.repeat(40)}});assert.equal(r.status,401)});

test('configured Apify alternative permits authenticated canonical Railway dispatch',async t=>{
 const key='k'.repeat(40),id='a'.repeat(32),base='https://jobs.ashbyhq.com/sarvam/f46a00ea-a25b-478d-92b9-7a2deb129f5b';let calls=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls++;assert.equal(options.redirect,'manual');
  if(url.endsWith('/workspace/available'))return Response.json({available:true});
  assert.equal(url,'https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/visible-fill.yml/dispatches');
  const body=JSON.parse(options.body);assert.equal(body.inputs.job_url,base);assert.equal(body.inputs.diagnostic_only,'false');return new Response(null,{status:204});
 });
 const env={APIFY_VALIDATION_TOKEN:'fixture-other-provider',EVENT_PREVIEW_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',RAILWAY_RUNNER_URL:'https://autonomous-career-agent-private-data-production.up.railway.app',RAILWAY_RUNNER_API_KEY:key,DB:{prepare(sql){return {bind(){return this},first:async()=>sql.startsWith('SELECT enabled')?{enabled:0}:sql.startsWith('INSERT INTO visible_fill_requests')?{workspace_id:id}:{n:0},all:async()=>({success:true,results:[]}),run:async()=>({success:true})}}}};
 const response=await onRequestPost({env,request:new Request('https://fixture.test',{method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify({workspace_id:id,job_url:base+'/application'})})});
 assert.equal(response.status,202);assert.equal(calls,2);
});

test('quarantined Ashby application URL stops before browser availability or dispatch',async t=>{
 const ai='https://jobs.ashbyhq.com/aiprise/41af4efa-a550-484e-afde-a9f5f3807eca';let remote=0;
 t.mock.method(globalThis,'fetch',async()=>{remote++;throw Error('unexpected remote request')});
 const key='a'.repeat(40);
 // A configured Apify alternative must not disable this Railway-only route.
 const env={APIFY_VALIDATION_TOKEN:'fixture-other-provider',EVENT_PREVIEW_ENABLED:'1',GH_REPO_OWNER:'anuroop258',GH_REPO_NAME:'autonomous-career-agent-cloud',GH_DISPATCH_TOKEN:'fixture',RAILWAY_RUNNER_URL:'https://autonomous-career-agent-private-data-production.up.railway.app',RAILWAY_RUNNER_API_KEY:key,DB:{prepare(sql){return {first:async()=>sql.startsWith('SELECT enabled')?{enabled:0}:{n:0},all:async()=>({success:true,results:[{payload:JSON.stringify({job_url:ai,target_url:ai})}]})}}}};
 const r=await onRequestPost({env,request:new Request('https://fixture.test',{method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify({workspace_id:'a'.repeat(32),job_url:ai+'/application'})})});
 assert.equal(r.status,409);assert.equal((await r.json()).code,'SUBMISSION_UNCERTAIN');assert.equal(remote,0);
});

import {onRequestPost as openWorkspace} from '../functions/api/owner/browser-workspace.js';
const workspaceOrigin='https://fixture.test';
const workspaceRunner='https://autonomous-career-agent-private-data-production.up.railway.app';
function workspaceEnv({native='0',enabled=0,legacy=0,event=0}={}){
 return {AUTOMATION_PASSWORD:'fixture-password',RAILWAY_RUNNER_API_KEY:'k'.repeat(40),RAILWAY_RUNNER_URL:workspaceRunner,EVENT_PREVIEW_ENABLED:'1',APIFY_VALIDATION_TOKEN:'fixture-token',OWNER_NATIVE_PORTAL_RUNS_ENABLED:native,DB:{prepare(sql){return {first:async()=>sql.startsWith('SELECT enabled')?{enabled}:sql.includes('FROM event_application_tasks')?{n:event}:{n:legacy}}}}};
}
function workspaceRequest(){return new Request(workspaceOrigin+'/api/owner/browser-workspace',{method:'POST',headers:{Origin:workspaceOrigin,'X-Automation-Password':'fixture-password'},body:JSON.stringify({portal:'blank'})})}
test('private Chrome launches with idle configured Apify alternative',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async(url,opts)=>{calls++;assert.equal(url,workspaceRunner+'/workspace/ticket');assert.equal(opts.redirect,'manual');return Response.json({url:workspaceRunner+'/workspace/#'+'a'.repeat(50),mode:'manual_only',expires_in:60})});
 const res=await openWorkspace({request:workspaceRequest(),env:workspaceEnv()});assert.equal(res.status,200);assert.equal(calls,1);
});
test('private Chrome retains native, continuous, legacy and uncertain event execution fences',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected launch')});
 for(const cfg of [{native:'1'},{enabled:1},{legacy:1},{event:1}]){
  const res=await openWorkspace({request:workspaceRequest(),env:workspaceEnv(cfg)});assert.equal(res.status,409);
 }
 assert.equal(calls,0);
});

function exactWorkspaceRequest(job_url,portal='blank'){return new Request(workspaceOrigin+'/api/owner/browser-workspace',{method:'POST',headers:{Origin:workspaceOrigin,'X-Automation-Password':'fixture-password'},body:JSON.stringify({portal,job_url})})}
function exactWorkspaceEnv(history=[]){
 const e=workspaceEnv();
 e.GH_REPO_OWNER='anuroop258';e.GH_REPO_NAME='autonomous-career-agent-cloud';e.GH_DISPATCH_TOKEN='fixture';
 e.DB={prepare(sql){return {first:async()=>sql.startsWith('SELECT enabled')?{enabled:0}:{n:0},all:async()=>({success:true,results:history})}}};
 return e;
}
const exactVacancy='https://jobs.ashbyhq.com/example/4eccaf98-ba19-42ea-b040-e0976d4dadfe';
test('one URL action passes canonical exact target to existing private runner, not the passive queue',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async(url,opts)=>{calls++;assert.equal(url,workspaceRunner+'/workspace/ticket');assert.equal(opts.redirect,'manual');assert.deepEqual(JSON.parse(opts.body),{portal:'blank',job_url:exactVacancy});return Response.json({url:workspaceRunner+'/workspace/#'+'a'.repeat(50),mode:'exact_fill_only',expires_in:60})});
 const res=await openWorkspace({request:exactWorkspaceRequest(exactVacancy+'/application?utm_source=fixture'),env:exactWorkspaceEnv()});
 assert.equal(res.status,200);assert.equal((await res.json()).mode,'exact_fill_only');assert.equal(calls,1);
});
test('invalid or quarantined exact vacancy never starts a workspace',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected request')});
 for(const url of [null,'',exactVacancy+'?jobId=wrong','https://example.com/apply']){
  assert.equal((await openWorkspace({request:exactWorkspaceRequest(url),env:exactWorkspaceEnv()})).status,400);
 }
 assert.equal((await openWorkspace({request:exactWorkspaceRequest(exactVacancy,'naukri'),env:exactWorkspaceEnv()})).status,400);
 const history=[{payload:JSON.stringify({job_url:exactVacancy,target_url:exactVacancy})}];
 assert.equal((await openWorkspace({request:exactWorkspaceRequest(exactVacancy+'/application'),env:exactWorkspaceEnv(history)})).status,409);
 assert.equal(calls,0);
});
test('old runner response is not represented as an exact URL launch',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({url:workspaceRunner+'/workspace/#'+'a'.repeat(50),mode:'manual_only',expires_in:60}));
 assert.equal((await openWorkspace({request:exactWorkspaceRequest(exactVacancy),env:exactWorkspaceEnv()})).status,503);
});

test('named isolated login remains usable during ATS automation and cannot request a vacancy',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async(url,opts)=>{calls++;assert.equal(url,workspaceRunner+'/workspace/ticket');assert.deepEqual(JSON.parse(opts.body),{portal:'naukri',login_only:true});return Response.json({url:workspaceRunner+'/workspace/#'+'a'.repeat(50),mode:'login_only',expires_in:60})});
 const call=(body,env)=>openWorkspace({env,request:new Request(workspaceOrigin+'/api/owner/browser-workspace',{method:'POST',headers:{Origin:workspaceOrigin,'X-Automation-Password':'fixture-password'},body:JSON.stringify(body)})});
 const login={portal:'naukri',login_only:true};
 assert.equal((await call(login,workspaceEnv({enabled:1,event:1}))).status,200);
 for(const invalid of [{portal:'blank',login_only:true},{...login,job_url:exactVacancy},{...login,login_only:false}])assert.equal((await call(invalid,workspaceEnv({enabled:1}))).status,400);
 assert.equal((await call(login,workspaceEnv({native:'1'}))).status,409);
 assert.equal((await call(login,workspaceEnv({legacy:1}))).status,409);
 assert.equal(calls,1);
});
