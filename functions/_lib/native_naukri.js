// Native Naukri uses the same D1 execution reservation as the ATS dispatcher.
// Individual Naukri Apply clicks require a durable, vacancy-specific intent.
export const runnerOrigin='https://autonomous-career-agent-private-data-production.up.railway.app';
export const marker='railway-native-naukri';
export const now=()=>new Date().toISOString();
export const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export const uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
export const validRun=v=>typeof v==='string'&&/^\d{1,24}$/.test(v);
export function configured(env){
 return !!env.DB&&env.EVENT_PREVIEW_ENABLED==='1'&&env.OWNER_NATIVE_PORTAL_RUNS_ENABLED!=='1'&&
 env.GH_REPO_OWNER==='anuroop258'&&env.GH_REPO_NAME==='autonomous-career-agent-cloud'&&
 !!env.GH_DISPATCH_TOKEN&&String(env.RAILWAY_RUNNER_URL||'').replace(/\/$/,'')===runnerOrigin&&String(env.RAILWAY_RUNNER_API_KEY||'').length>=32;
}
export function jobIdentity(value){
 try{const u=new URL(value);if(u.protocol!=='https:'||!['www.naukri.com','naukri.com'].includes(u.hostname)||u.username||u.password||u.port)return null;
 const match=/^\/job-listings-[^/]+-(\d{6,24})\/?$/i.exec(u.pathname);
 return match?'naukri:'+match[1]:null;}catch{return null;}
}
export const schema=`CREATE TABLE IF NOT EXISTS native_naukri_intents(
 job_key TEXT PRIMARY KEY, job_url TEXT NOT NULL, task_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('ARMED','CONFIRMED','UNCERTAIN')),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, receipt_sha256 TEXT)`;
export const reserveRunSql=`INSERT INTO tasks(task_id,portal,max_jobs,status,requested_at,updated_at)
 SELECT ?,'naukri',?,'queued',?,?
 WHERE NOT EXISTS(SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))
 AND NOT EXISTS(SELECT 1 FROM event_application_tasks WHERE state='CLAIMED' OR (state='UNKNOWN_OUTCOME' AND stop_requested=0))
 AND NOT EXISTS(SELECT 1 FROM event_continuous_dispatch WHERE state IN ('dispatching','accepted','running','invoking','blocked'))
 AND NOT EXISTS(SELECT 1 FROM visible_fill_requests WHERE status IN ('dispatching','accepted','executing'))
 AND EXISTS(SELECT 1 FROM private_portal_sessions WHERE portal='naukri')`;
export const reserveIntentSql=`INSERT INTO native_naukri_intents(job_key,job_url,task_id,state,created_at,updated_at)
 SELECT ?,?,?,'ARMED',?,? WHERE EXISTS(SELECT 1 FROM tasks t JOIN task_details d ON d.task_id=t.task_id
 WHERE t.task_id=? AND t.portal='naukri' AND t.status='running' AND t.stop_requested=0 AND d.job_ref=?
 AND (SELECT COUNT(*) FROM native_naukri_intents i WHERE i.task_id=t.task_id)<t.max_jobs)
 ON CONFLICT(job_key) DO NOTHING RETURNING job_key`;
export async function runner(env,path,body){
 return fetch(runnerOrigin+path,{method:body===undefined?'GET':'POST',redirect:'manual',signal:AbortSignal.timeout(60000),
 headers:{Authorization:'Bearer '+env.RAILWAY_RUNNER_API_KEY,'Content-Type':'application/json','User-Agent':'CareerAgent-Native-Naukri'},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
export async function startNative(env,maxJobs){
 if(!configured(env))return reply({detail:'Naukri Railway integration is not configured'},503);
 try{
 const health=await runner(env,'/health');if(!health.ok||(await health.json()).native_naukri_supported!==true)return reply({detail:'Native Naukri runtime is not deployed'},503);
 await env.DB.prepare(schema).run();
 const id=crypto.randomUUID(),t=now();
 const result=await env.DB.batch([env.DB.prepare(reserveRunSql).bind(id,maxJobs,t,t),
 env.DB.prepare("INSERT INTO task_details(task_id,operation,job_ref,created_at) SELECT task_id,'job_search',?,? FROM tasks WHERE task_id=?").bind(marker,t,id)]);
 if(!result.every(r=>r.success)||result[0].meta?.changes!==1)return reply({detail:'Another execution is active or no saved Naukri session exists'},409);
 let response;
 try{response=await fetch('https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/free-cloud-run.yml/dispatches',{
 method:'POST',headers:{Authorization:'Bearer '+env.GH_DISPATCH_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'CareerAgent-Native-Naukri'},
 body:JSON.stringify({ref:'main',inputs:{operation:'naukri_native',portal:'naukri',max_jobs:String(maxJobs),request_id:id,confirm_submit:'YES',job_ref:''}})})}
 catch{return reply({detail:'Native dispatch acknowledgement uncertain',task_id:id},502)}
 if(response.status!==204){await env.DB.prepare("UPDATE tasks SET status='failed',error=?,finished_at=?,updated_at=? WHERE task_id=?").bind('Native dispatch rejected: '+response.status,t,t,id).run();return reply({detail:'Native workflow dispatch rejected'},502);}
 return reply({ok:true,task_id:id,portal:'naukri',status:'queued',max_jobs:maxJobs},202);
 }catch{return reply({detail:'Native runtime or execution ledger unavailable'},503);}
}
export async function nativeTask(env,id){
 if(!uuid(id))return null;
 return env.DB.prepare("SELECT t.* FROM tasks t JOIN task_details d ON d.task_id=t.task_id WHERE t.task_id=? AND t.portal='naukri' AND d.job_ref=?").bind(id,marker).first();
}
const nativeStages=new Set(['connecting_browser','verifying_login','searching','matching','applying','receipt_confirmed','waiting_for_owner']);
const nativeReasons=new Set(['LOGIN_REQUIRED','LOGIN_UNVERIFIED','HUMAN_VERIFICATION_REQUIRED','QUESTION_UNRESOLVED','ACCESS_DENIED','RATE_LIMITED','UNEXPECTED_ORIGIN','PRECLICK_ERROR','RUNTIME_ERROR','ORIGINAL_TAB_CHANGED','SUBMISSION_UNCERTAIN']);
const nativeCounts=['discovered','search_pages','inspected','eligible','attempted','applications_submitted','skipped','preclick_errors'];
export function nativeProgress(data){
 const counts=nativeCounts.map(k=>k+'='+Math.max(0,Math.min(10000,Number.isInteger(data[k])?data[k]:0))).join('; ');
 const stage=nativeStages.has(data.stage)?data.stage:'unknown';
 const reason=nativeReasons.has(data.reason)?'; reason='+data.reason:'';
 return 'stage='+stage+reason+'; '+counts;
}
export async function nativeCallback(env,b){
 const task=await nativeTask(env,b.task_id);if(!task)return reply({detail:'Native task not found'},404);
 if(b.action==='progress'){
 if(!nativeStages.has(b.stage)||(b.reason!=null&&!nativeReasons.has(b.reason))||nativeCounts.some(k=>!Number.isInteger(b[k])||b[k]<0||b[k]>10000))return reply({detail:'Invalid native diagnostic'},400);
 const row=await env.DB.prepare("UPDATE tasks SET log_tail=?,updated_at=? WHERE task_id=? AND status='running' AND stop_requested=0 RETURNING task_id").bind(nativeProgress(b),now(),task.task_id).first();
 return reply({recorded:!!row});
 }
 if(b.action==='check'){
 const n=await env.DB.prepare("SELECT COUNT(*) AS n FROM native_naukri_intents WHERE task_id=? AND state='CONFIRMED'").bind(task.task_id).first();
 return reply({allowed:task.status==='running'&&!task.stop_requested,max_jobs:task.max_jobs,resume:String(task.error||'').startsWith('NATIVE_RESUME:'),confirmed:n?.n??0});
 }
 if(b.action==='pause'||b.action==='resume_consumed'){
 if(!['LOGIN_REQUIRED','HUMAN_VERIFICATION_REQUIRED','QUESTION_UNRESOLVED'].includes(b.reason))return reply({detail:'Invalid pause reason'},400);
 const r=await env.DB.prepare("UPDATE tasks SET error=?,updated_at=? WHERE task_id=? AND status='running' AND stop_requested=0 AND (?='pause' OR error=?) RETURNING task_id").bind(b.action==='pause'?'NATIVE_PAUSE:'+b.reason:null,now(),task.task_id,b.action,'NATIVE_RESUME:'+b.reason).first();
 return reply(b.action==='pause'?{paused:!!r}:{resumed:!!r});
 }
 if(b.action==='reserve'){
 const id=jobIdentity(b.url);if(!id||task.status!=='running'||task.stop_requested)return reply({authorized:false});
 const t=now(),r=await env.DB.prepare(reserveIntentSql).bind(id,b.url,task.task_id,t,t,task.task_id,marker).first();
 return reply({authorized:!!r});
 }
 if(b.action==='receipt'||b.action==='uncertain'){
 const id=jobIdentity(b.url);if(!id)return reply({detail:'Invalid Naukri identity'},400);
 const confirmed=b.action==='receipt';
 if(confirmed&&!/^[a-f0-9]{64}$/.test(b.receipt_sha256||''))return reply({detail:'Missing receipt evidence'},400);
 const r=await env.DB.prepare("UPDATE native_naukri_intents SET state=?,updated_at=?,receipt_sha256=? WHERE job_key=? AND task_id=? AND state='ARMED' RETURNING state").bind(confirmed?'CONFIRMED':'UNCERTAIN',now(),confirmed?b.receipt_sha256:null,id,task.task_id).first();
 if(!r){const old=await env.DB.prepare("SELECT state,receipt_sha256 FROM native_naukri_intents WHERE job_key=? AND task_id=?").bind(id,task.task_id).first();if(confirmed&&old?.state==='CONFIRMED'&&old.receipt_sha256===b.receipt_sha256)return reply({state:'CONFIRMED'});return reply({detail:'Intent not armed'},409);}
 return reply(r);
 }
 return reply({detail:'Unsupported native action'},400);
}
