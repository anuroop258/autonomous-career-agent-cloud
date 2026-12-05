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
    if (new URL(url).pathname==="/health") return Response.json({status:"ready",applications_enabled:false});
    if (new URL(url).pathname==="/health") return Response.json({status:"ready",applications_enabled:false});
    assert.match(url,/free-cloud-run\.yml\/dispatches$/);
    assert.equal(options.redirect,"manual");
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
    if (new URL(url).pathname==="/health") return Response.json({status:"ready",applications_enabled:false});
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
    if (new URL(url).pathname==="/health") return Response.json({status:"ready",applications_enabled:false});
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
  t.mock.method(globalThis,"fetch",async(url)=>{if(new URL(url).pathname==="/health")return Response.json({status:"ready",applications_enabled:false});calls++;throw new Error("network");});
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

test("authenticated diagnostics describe bindings without revealing values or dispatching",async(t)=>{
  let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;throw Error("unexpected")});
  for (const flag of [undefined,0,1,true,"0","1","1\n"]) {
    const env={...envFor(),PROVIDER_VALIDATION_ENABLED:flag,CF_PAGES_COMMIT_SHA:"b".repeat(40)};
    const response=await onRequest({env,request:new Request("https://example.com/api/worker/provider-validation",{headers:{"X-API-Key":"internal-secret"}}),next:()=>onRequestGet({env})});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.diagnostics.enable_flag_exact_one,flag==="1");
    assert.equal(data.diagnostics.enable_flag_type,typeof flag);
    assert.equal(data.diagnostics.enable_flag_present,flag!==undefined);
    assert.equal(data.diagnostics.enable_flag_whitespace_mismatch,flag==="1\n");
    assert.equal(data.diagnostics.railway_configured,true);
    assert.equal(data.diagnostics.deployment_commit,"b".repeat(40));
    const serialized=JSON.stringify(data);
    for (const secret of ["internal-secret","gh-secret","apify-secret","a".repeat(32),"test.up.railway.app"]) {
      assert.equal(serialized.includes(secret),false);
    }
  }
  const env=envFor();
  let reached=false;
  assert.equal((await onRequest({env,request:new Request("https://example.com/api/worker/provider-validation"),next:()=>{reached=true;return onRequestGet({env})}})).status,401);
  assert.equal(reached,false);assert.equal(calls,0);
});
test("non-exact enable flags remain disabled before reservation or dispatch",async(t)=>{
  let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;throw Error("unexpected")});
  for(const flag of [undefined,1,true,"true","1\n"," 1"]) {
    const env={...envFor(),PROVIDER_VALIDATION_ENABLED:flag};
    assert.equal((await invoke(env,valid("railway"))).status,503);
    assert.equal(env.DB.rows.size,0);
  }
  assert.equal(calls,0);
});

test("redirects never forward credentials or count as a successful validation",async(t)=>{
  const env=envFor();let calls=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if (new URL(url).pathname==="/health") return Response.json({status:"ready",applications_enabled:false});
    calls++;assert.equal(options.redirect,"manual");
    return new Response(null,{status:302,headers:{Location:"https://unapproved.example"}});
  });
  const response=await invoke(env,valid("railway"));
  assert.equal(response.status,502);assert.equal((await response.json()).status,"unknown");assert.equal(calls,1);
  assert.equal((await invoke(env,valid("railway"))).status,409);
});
test("arbitrary recovery identifiers cannot bypass the daily reservation",async(t)=>{
  const env=envFor();let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;throw Error("unexpected")});
  assert.equal((await invoke(env,{...valid("railway"),resume_synthetic_request_id:"arbitrary"})).status,409);
  assert.equal((await invoke(env,{...valid("github"),resume_synthetic_request_id:"provider-smoke-290e6db8-2b29-4218-a593-4a6b6821a0a2"})).status,409);
  assert.equal(calls,0);assert.equal(env.DB.rows.size,0);
});

test("proven legacy pre-dispatch recovery claims one existing row atomically and retains its identity",async(t)=>{
  const {DatabaseSync}=await import("node:sqlite");
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE log_events(run_id TEXT,event_type TEXT,platform TEXT,payload_json TEXT,created_at TEXT); CREATE TABLE provider_validation_runs(day_utc TEXT,provider TEXT,request_id TEXT UNIQUE,status TEXT,http_status INTEGER,created_at TEXT,updated_at TEXT,PRIMARY KEY(day_utc,provider))");
  const env=envFor(),day=new Date().toISOString().slice(0,10),id="provider-smoke-290e6db8-2b29-4218-a593-4a6b6821a0a2";
  db.prepare("INSERT INTO provider_validation_runs VALUES(?,?,?,'unknown',NULL,'original-created','original-updated')").run(day,"railway",id);
  env.DB={prepare(sql){return{bind(...args){return{async run(){return{success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}}}}}}},async batch(statements){db.exec("BEGIN");try{const out=[];for(const statement of statements)out.push(await statement.run());db.exec("COMMIT");return out}catch(e){db.exec("ROLLBACK");throw e}}};
  const NativeRequest=globalThis.Request;
  t.after(()=>{globalThis.Request=NativeRequest});
  globalThis.Request=class extends NativeRequest {
    constructor(url,options){if(options?.redirect==="error")throw new TypeError("Unsupported redirect mode");super(url,options)}
  };
  let calls=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{if(new URL(url).pathname==="/health")return Response.json({status:"ready",applications_enabled:false});calls++;assert.equal(options.redirect,"manual");return Response.json({status:"VALIDATION_PASSED",applications_submitted:0})});
  const body={...valid("railway"),resume_synthetic_request_id:id};
  const responses=[await invoke(env,body),await invoke(env,body)];
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);assert.equal(calls,1);
  const row=db.prepare("SELECT * FROM provider_validation_runs").get();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM log_events").get().n,1);
  assert.equal(row.request_id,id);assert.equal(row.created_at,"original-created");assert.equal(row.status,"passed");
  assert.equal((await invoke(env,body)).status,409);assert.equal(calls,1);
});
test("synthetic-only 503 recovery audits the prior outcome without resetting state",async(t)=>{
  const {DatabaseSync}=await import("node:sqlite");
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE log_events(run_id TEXT,event_type TEXT,platform TEXT,payload_json TEXT,created_at TEXT); CREATE TABLE provider_validation_runs(day_utc TEXT,provider TEXT,request_id TEXT UNIQUE,status TEXT,http_status INTEGER,created_at TEXT,updated_at TEXT,PRIMARY KEY(day_utc,provider))");
  const env=envFor(),day=new Date().toISOString().slice(0,10),id="provider-smoke-290e6db8-2b29-4218-a593-4a6b6821a0a2";
  db.prepare("INSERT INTO provider_validation_runs VALUES(?,?,?,'unknown',503,'original-created','original-updated')").run(day,"railway",id);
  env.DB={prepare(sql){return{bind(...args){return{async run(){return{success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}}}}}}},async batch(statements){db.exec("BEGIN");try{const out=[];for(const statement of statements)out.push(await statement.run());db.exec("COMMIT");return out}catch(e){db.exec("ROLLBACK");throw e}}};
  const NativeRequest=globalThis.Request;
  t.after(()=>{globalThis.Request=NativeRequest});
  globalThis.Request=class extends NativeRequest {
    constructor(url,options){if(options?.redirect==="error")throw new TypeError("Unsupported redirect mode");super(url,options)}
  };
  let calls=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{if(new URL(url).pathname==="/health")return Response.json({status:"ready",applications_enabled:false});calls++;assert.equal(options.redirect,"manual");return Response.json({status:"VALIDATION_PASSED",applications_submitted:0})});
  const body={...valid("railway"),resume_synthetic_request_id:id};
  const responses=[await invoke(env,body),await invoke(env,body)];
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);assert.equal(calls,1);
  const row=db.prepare("SELECT * FROM provider_validation_runs").get();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM log_events").get().n,1);
  assert.equal(JSON.parse(db.prepare("SELECT payload_json FROM log_events").get().payload_json).prior_http_status,503);
  assert.equal(row.request_id,id);assert.equal(row.created_at,"original-created");assert.equal(row.status,"passed");
  assert.equal((await invoke(env,body)).status,409);assert.equal(calls,1);
});

test("a sleeping or unhealthy Railway service never consumes a reservation or receives a validation POST",async(t)=>{
  const env=envFor();let calls=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{calls++;assert.equal(new URL(url).pathname,"/health");assert.equal(options.method,undefined);return new Response(null,{status:503})});
  assert.equal((await invoke(env,valid("railway"))).status,503);
  assert.equal(env.DB.rows.size,0);assert.equal(calls,1);
});
