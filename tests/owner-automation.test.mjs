import test from "node:test";
import assert from "node:assert/strict";
import {onRequestGet,onRequestPost} from "../functions/api/owner/automation.js";
const req=(key,body)=>new Request("https://example.com/api/owner/automation",{method:body?"POST":"GET",headers:{"X-Automation-Password":key,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
function env(){return {AUTOMATION_PASSWORD:"owner-secret",DASHBOARD_API_KEY:"internal-secret",PROVIDER_VALIDATION_ENABLED:"1",GH_REPO_OWNER:"anuroop258",GH_REPO_NAME:"autonomous-career-agent-cloud",GH_DISPATCH_TOKEN:"github-secret",RAILWAY_RUNNER_URL:"https://example.up.railway.app",RAILWAY_RUNNER_API_KEY:"r".repeat(32),DB:{prepare(sql){return {async all(){return {success:true,results:sql.includes("provider_validation_runs")?[{provider:"railway",request_id:"test-id",status:"passed",day_utc:"2026-12-05",secret:"not-public"}]:[{task_id:"t",portal:"naukri",status:"queued",log_tail:"private log",error:"private error"}]}}}}}}}
test("unauthenticated callers never touch database or dispatch",async()=>{
 const e=env();e.DB={prepare(){throw Error("must not access")}};
 assert.equal((await onRequestGet({request:req(""),env:e})).status,401);
 assert.equal((await onRequestPost({request:req("bad",{provider:"github",confirm_validation:true}),env:e})).status,401);
 assert.equal((await onRequestGet({request:req(""),env:{}})).status,503);
});
test("owner status is sanitized and does not claim application readiness",async()=>{
 const r=await onRequestGet({request:req("owner-secret"),env:env()});assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.mode,"validation_only");assert.equal(data.applications_enabled,false);
 assert.equal(data.providers.railway,true);assert.equal(data.providers.apify,false);
 assert.equal(data.tasks.some(t=>t.log_tail!==undefined),false);assert.equal(data.runs[0].secret,undefined);
 for(const secret of ["owner-secret","internal-secret","github-secret","private log","private error"]) assert.equal(JSON.stringify(data).includes(secret),false);
 assert.equal(r.headers.get("Cache-Control"),"no-store");
});
test("owner route cannot enable application execution or incident recovery",async()=>{
 for(const body of [{provider:"railway",confirm_validation:true,resume_synthetic_request_id:"x"},{operation:"job_search",confirm_submit:"YES"},{provider:"railway",confirm_validation:false}]){
  assert.equal((await onRequestPost({request:req("owner-secret",body),env:env()})).status,400);
 }
});
test("owner route retains provider enable switch",async()=>{
 assert.equal((await onRequestPost({request:req("owner-secret",{provider:"railway",confirm_validation:true}),env:{...env(),PROVIDER_VALIDATION_ENABLED:"0"}})).status,503);
});
