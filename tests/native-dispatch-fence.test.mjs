import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {onRequestPost} from "../functions/api/automation/start.js";
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE tasks(task_id TEXT PRIMARY KEY,portal TEXT,max_jobs INTEGER,status TEXT,requested_at TEXT,updated_at TEXT,error TEXT,finished_at TEXT);CREATE TABLE task_details(task_id TEXT PRIMARY KEY,operation TEXT,job_ref TEXT,created_at TEXT);");
 const wrap=(sql,args=[])=>({bind:(...a)=>wrap(sql,a),run:async()=>({success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}})});
 const env={GH_DISPATCH_TOKEN:"test",GH_REPO_OWNER:"example",GH_REPO_NAME:"repo",DB:{prepare:sql=>wrap(sql),batch:async xs=>{db.exec("BEGIN");try{const result=[];for(const x of xs)result.push(await x.run());db.exec("COMMIT");return result;}catch(e){db.exec("ROLLBACK");throw e;}}}};
 const call=portal=>onRequestPost({env,request:new Request("https://example.test/api/automation/start",{method:"POST",body:JSON.stringify({portal,max_jobs:1,confirmed:true})})});
 return {db,env,call};
}
test("a second native Start cannot dispatch while the first reservation is active",async()=>{
 const f=fixture(),original=globalThis.fetch;let dispatches=0;
 try{globalThis.fetch=async()=>{dispatches++;return new Response(null,{status:204});};assert.equal((await f.call("naukri")).status,202);assert.equal((await f.call("indeed")).status,409);assert.equal(dispatches,1);assert.equal(f.db.prepare("SELECT count(*) n FROM task_details").get().n,1);}
 finally{globalThis.fetch=original;}
});
test("a lost dispatch acknowledgement retains the reservation and blocks duplicates",async()=>{
 const f=fixture(),original=globalThis.fetch;
 try{globalThis.fetch=async()=>{throw Error("lost");};assert.equal((await f.call("naukri")).status,502);assert.equal(f.db.prepare("SELECT status FROM tasks").get().status,"queued");assert.equal((await f.call("indeed")).status,409);}
 finally{globalThis.fetch=original;}
});
test("legacy start is fenced off while V7 event gateway is enabled",async()=>{
 const f=fixture();f.env.EVENT_PREVIEW_ENABLED="1";assert.equal((await f.call("naukri")).status,409);assert.equal(f.db.prepare("SELECT count(*) n FROM tasks").get().n,0);
});
