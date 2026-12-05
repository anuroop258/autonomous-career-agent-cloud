// Separate, read-only owner surface and lease-fenced worker ingestion.
import {reply,equal,validate,seal,unseal} from '../_lib/browser_observation.js';
const ttl=86400;
const identity=(id,attempt)=>id+':'+attempt;
export async function onRequestPost({request,env}){
 const secret=env.EVENT_WORKER_KEY;
 if(!env.DB||typeof secret!=='string'||secret.length<32)return reply({detail:'Browser observation unavailable'},503);
 if(!equal(secret,request.headers.get('X-Event-Key')||''))return reply({detail:'Unauthorized'},401);
 const length=Number(request.headers.get('Content-Length')||0);
 if(length>320000)return reply({detail:'Snapshot too large'},413);
 let b;try{const reader=request.body?.getReader();if(!reader)return reply({detail:'Missing body'},400);let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>320000){await reader.cancel();return reply({detail:'Snapshot too large'},413);}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}b=JSON.parse(new TextDecoder().decode(bytes));}catch{return reply({detail:'Invalid JSON'},400);}
 const v=validate(b);if(!v)return reply({detail:'Invalid snapshot'},400);
 const now=Math.floor(Date.now()/1000);
 try{
  const task=await env.DB.prepare("SELECT attempt FROM event_application_tasks WHERE task_id=? AND lease=? AND ((state='CLAIMED' AND lease_until>?) OR (?=1 AND state<>'CLAIMED' AND updated_at>=?))").bind(b.task_id,b.lease,now,Number(b.terminal),now-120).first();
  if(!task)return reply({detail:'Lease not current'},409);
  const cipher=await seal(secret,v,identity(b.task_id,task.attempt));
  // Repeat the lease check atomically with insertion; never accept a stale attempt.
  const row=await env.DB.prepare(`INSERT INTO browser_observations(task_id,attempt,sequence,received_at,terminal,ciphertext)
  SELECT task_id,attempt,?,?,?,? FROM event_application_tasks WHERE task_id=? AND lease=? AND attempt=? AND ((state='CLAIMED' AND lease_until>?) OR (?=1 AND state<>'CLAIMED' AND updated_at>=?))
  ON CONFLICT(task_id,attempt) DO UPDATE SET sequence=excluded.sequence,received_at=excluded.received_at,terminal=excluded.terminal,ciphertext=excluded.ciphertext
  WHERE browser_observations.terminal=0 AND excluded.sequence>browser_observations.sequence AND (excluded.terminal=1 OR excluded.received_at>=browser_observations.received_at+4) RETURNING task_id`).bind(b.sequence,now,Number(b.terminal),cipher,b.task_id,b.lease,task.attempt,now,Number(b.terminal),now-120).first();
  await env.DB.prepare('DELETE FROM browser_observations WHERE received_at<?').bind(now-ttl).run();
  return reply({accepted:!!row},row?200:409);
 }catch{return reply({detail:'Observation storage unavailable'},503);}
}
export async function onRequestGet({request,env}){
 if(!env.AUTOMATION_PASSWORD||!env.DB||String(env.EVENT_WORKER_KEY||'').length<32)return reply({detail:'Browser observation unavailable'},503);
 if(!equal(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||''))return reply({detail:'Unauthorized'},401);
 const now=Math.floor(Date.now()/1000);
 try{
  const rows=await env.DB.prepare('SELECT task_id,attempt,received_at,terminal FROM browser_observations WHERE received_at>=? ORDER BY received_at DESC LIMIT 30').bind(now-ttl).all();
  const history=rows.results||[];const q=new URL(request.url).searchParams;
  const chosen=q.has('task_id')?history.find(x=>x.task_id===q.get('task_id')&&String(x.attempt)===q.get('attempt')):history[0];
  if(!chosen)return reply({history,snapshot:null});
  const row=await env.DB.prepare('SELECT * FROM browser_observations WHERE task_id=? AND attempt=? AND received_at>=?').bind(chosen.task_id,chosen.attempt,now-ttl).first();
  if(!row)return reply({history,snapshot:null});
  const value=await unseal(env.EVENT_WORKER_KEY,row.ciphertext,identity(row.task_id,row.attempt));
  const task=await env.DB.prepare('SELECT state,outcome,attempt,lease_until,stop_requested FROM event_application_tasks WHERE task_id=?').bind(row.task_id).first();
  const fresh=!row.terminal&&now-row.received_at<=15&&task?.state==='CLAIMED'&&task.attempt===row.attempt&&task.lease_until>now&&!task.stop_requested;
  return reply({history,snapshot:{task_id:row.task_id,attempt:row.attempt,received_at:row.received_at,terminal:!!row.terminal,fresh,ledger_state:task?.state??null,ledger_outcome:task?.outcome??null,...value}});
 }catch{return reply({detail:'Observation storage unavailable; migration or key may be missing'},503);}
}
