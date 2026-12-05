import test from "node:test";
import assert from "node:assert/strict";
import {onRequestPost,onRequestGet} from "../functions/api/worker/provider-validation.js";
import {onRequest} from "../functions/_middleware.js";

function database() {
  const rows=new Map();
  return {rows,prepare(sql) {
    let args=[];
    return {bind(...values){args=values;return this;},async run(){
      if (sql.startsWith("INSERT")) {
        const [day,provider,id,stamp]=args,key=day+provider;
        if (rows.has(key)) return {success:true,meta:{changes:0}};
        rows.set(key,{day_utc:day,provider,request_id:id,status:"reserved",created_at:stamp});
        return {success:true,meta:{changes:1}};
      }
      const [status,http,stamp,day,provider,id]=args,row=rows.get(day+provider);
      if (!row || row.request_id!==id) return {success:true,meta:{changes:0}};
      Object.assign(row,{status,http_status:http,updated_at:stamp});
      return {success:true,meta:{changes:1}};
    },async all(){return {success:true,results:[...rows.values()]};}};
  }};
}
const envFor=()=>({DB:database(),PROVIDER_VALIDATION_ENABLED:"1",DASHBOARD_API_KEY:"internal-secret",
 GH_REPO_OWNER:"anuroop258",GH_REPO_NAME:"autonomous-career-agent-cloud",GH_DISPATCH_TOKEN:"gh-secret",
 APIFY_VALIDATION_ACTOR_ID:"ABCDEFGHIJKLMNOPQ",APIFY_VALIDATION_TOKEN:"apify-secret",
 RAILWAY_RUNNER_URL:"https://test.up.railway.app",RAILWAY_RUNNER_API_KEY:"a".repeat(32)});
const req=(body,key="internal-secret")=>new Request("https://example.com/api/worker/provider-validation",{method:"POST",headers:{"Content-Type":"application/json","X-API-Key":key},body:JSON.stringify(body)});
const valid=(provider)=>({provider,confirm_validation:true});
const invoke=(env,body)=>onRequestPost({request:req(body),env});

test("disabled, missing authorization, and arbitrary operation cannot dispatch",async(t)=>{
  const env=envFor();let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;throw Error("unexpected")});
  assert.equal((await invoke({...env,PROVIDER_VALIDATION_ENABLED:"0"},valid("github"))).status,503);
  assert.equal((await onRequest({env,request:req(valid("github"),"wrong"),next:()=>onRequestPost({env,request:req(valid("github"))})})).status,401);
  assert.equal((await invoke(env,{...valid("github"),operation:"job_search"})).status,400);
  assert.equal((await invoke(env,{provider:"apify"})).status,400);
  assert.equal((await invoke(env,valid("unknown"))).status,400);
  assert.equal(calls,0);
});
test("GitHub is accepted not passed and never confirms submission",async(t)=>{
  const env=envFor();
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.match(url,/free-cloud-run\.yml\/dispatches$/);
    assert.equal(options.redirect,"error");
    const b=JSON.parse(options.body);
    assert.equal(b.inputs.operation,"smoke_test");
    assert.equal(b.inputs.confirm_submit,"NO");
    return new Response(null,{status:204});
  });
  const r=await invoke(env,valid("github"));assert.equal(r.status,202);assert.equal((await r.json()).status,"accepted");
  assert.equal((await invoke(env,valid("github"))).status,409);
});
test("Apify uses pinned build, fixed resource bounds, limited permissions and synthetic input",async(t)=>{
  const env=envFor();
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    const u=new URL(url);assert.equal(u.host,"api.apify.com");assert.equal(u.searchParams.get("build"),"0.0.2");
    assert.equal(u.searchParams.get("maxTotalChargeUsd"),"0.10");assert.equal(u.searchParams.get("timeout"),"180");
    assert.equal(u.searchParams.get("memory"),"1024");assert.equal(u.searchParams.get("restartOnError"),"false");
    assert.equal(u.searchParams.get("forcePermissionLevel"),"LIMITED_PERMISSIONS");
    assert.deepEqual(JSON.parse(options.body),{operation:"validate"});
    assert.equal(options.headers.Authorization,"Bearer apify-secret");
    return Response.json({status:"VALIDATION_PASSED",applications_submitted:0,extra:"never returned"});
  });
  const r=await invoke(env,valid("apify"));assert.equal(r.status,200);
  const b=await r.json();assert.equal(b.status,"passed");assert.equal(b.applications_enabled,false);assert.equal(b.extra,undefined);
});
test("Railway restricts origin, rejects missing key and unexpected submission result",async(t)=>{
  const env=envFor();let calls=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    calls++;assert.equal(url,"https://test.up.railway.app/validate");
    assert.deepEqual(JSON.parse(options.body),{operation:"validate"});
    return Response.json({status:"VALIDATION_PASSED",applications_submitted:1});
  });
  assert.equal((await invoke({...env,RAILWAY_RUNNER_URL:"https://evil.up.railway.app.evil.com"},valid("railway"))).status,503);
  assert.equal((await invoke({...env,RAILWAY_RUNNER_API_KEY:""},valid("railway"))).status,503);
  assert.equal(calls,0);
  assert.equal((await invoke(env,valid("railway"))).status,502);
  assert.equal(calls,1);
});
test("concurrent reservation permits only one request and unknown results are not retried",async(t)=>{
  const env=envFor();let calls=0;
  t.mock.method(globalThis,"fetch",async()=>{calls++;throw new Error("network");});
  const results=await Promise.all([invoke(env,valid("railway")),invoke(env,valid("railway"))]);
  assert.deepEqual(results.map(r=>r.status).sort(),[409,502]);assert.equal(calls,1);
  const ledger=await (await onRequestGet({env})).json();
  assert.equal(ledger.runs[0].status,"unknown");
  assert.equal((await invoke(env,valid("railway"))).status,409);
});
test("missing database schema prevents upstream execution",async(t)=>{
  const env=envFor();env.DB={prepare(){throw Error("missing table")}};
  let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;throw Error("unexpected")});
  assert.equal((await invoke(env,valid("apify"))).status,503);assert.equal(calls,0);
});
