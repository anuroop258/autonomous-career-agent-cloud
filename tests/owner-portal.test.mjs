import test from "node:test";
import assert from "node:assert/strict";
import {onRequestPost,portalReadiness} from "../functions/api/owner/portal.js";
const req=(body,key="owner")=>new Request("https://example.test/api/owner/portal",{method:"POST",headers:{"X-Automation-Password":key,"Content-Type":"application/json"},body:JSON.stringify(body)});
const env={AUTOMATION_PASSWORD:"owner"};
test("native portal start is off by default, even with explicit submission confirmation",async()=>{
 const b={action:"start",portal:"naukri",max_jobs:1,confirm_submission:true};
 assert.equal((await onRequestPost({request:req(b),env})).status,409);
 assert.equal((await onRequestPost({request:req(b,"bad"),env})).status,401);
});
test("per-portal approval only",()=>{
 assert.equal(portalReadiness({...env,OWNER_NATIVE_PORTAL_RUNS_ENABLED:"1",OWNER_VERIFIED_PORTALS:"linkedin"}).linkedin,true);
 assert.equal(portalReadiness({...env,OWNER_NATIVE_PORTAL_RUNS_ENABLED:"1",OWNER_VERIFIED_PORTALS:"linkedin"}).naukri,false);
});
test("stop requires exact portal and task, never stops a different portal",async()=>{
 const e={...env,DB:{prepare(){return {bind(){return {first:async()=>({portal:"indeed"})}}}}}};
 assert.equal((await onRequestPost({request:req({action:"stop",portal:"naukri",task_id:"task"}),env:e})).status,404);
 assert.equal((await onRequestPost({request:req({action:"stop",portal:"indeed"}),env:e})).status,400);
});
test("no hidden operation or unspecified submission",async()=>{
 const e={...env,OWNER_NATIVE_PORTAL_RUNS_ENABLED:"1",OWNER_VERIFIED_PORTALS:"naukri"};
 assert.equal((await onRequestPost({request:req({action:"start",portal:"naukri",max_jobs:1}),env:e})).status,400);
 assert.equal((await onRequestPost({request:req({action:"start",portal:"naukri",max_jobs:1,confirm_submission:true,operation:"smoke_test"}),env:e})).status,400);
});
