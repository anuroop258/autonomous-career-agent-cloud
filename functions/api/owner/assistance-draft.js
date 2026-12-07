// Owner-only read of a bounded form draft. This is not a live browser checkpoint,
// a submission authorization, or a mechanism to replay a CAPTCHA.
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer'}});
const reasons=new Set(['CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED','ATS_REVIEW_READY','READY_TO_SUBMIT']);
const schema="CREATE TABLE IF NOT EXISTS assistance_drafts (task_id TEXT PRIMARY KEY, lease TEXT NOT NULL, saved_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, nonce TEXT NOT NULL, ciphertext TEXT NOT NULL)";
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const eq=(a,b)=>{if(typeof a!=='string'||!a||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0};
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=b=>btoa(String.fromCharCode(...b));
const unb64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const unsafe=/password|passcode|captcha|recaptcha|turnstile|hcaptcha|one.time|\botp\b|security.code|verification.code|access.token|secret|social.security|\bssn\b|aadhaar|aadhar|passport|credit.card|bank.account|tax.identification/i;
const kinds=new Set(['text','email','tel','url','number','date','month','textarea','select','checkbox','radio','attachment']);
function validate(fields){
 if(!Array.isArray(fields)||fields.length<1||fields.length>80)return false;
 return fields.every(f=>f&&typeof f==='object'&&Object.keys(f).length===3&&typeof f.label==='string'&&f.label.trim().length>0&&f.label.length<=300&&!unsafe.test(f.label)&&kinds.has(f.kind)&&typeof f.value==='string'&&f.value.length<=2048&&f.value.trim().length>0&&(!['checkbox','radio'].includes(f.kind)||f.value==='Selected'));
}
async function keyFor(secret){
 const root=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',root,enc.encode('careeragent-assistance-draft-v1'));
 return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
}
async function seal(secret,id,lease,fields){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const raw=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(id+':'+lease)},await keyFor(secret),enc.encode(JSON.stringify(fields))));
 return {nonce:b64(iv),ciphertext:b64(raw)};
}
async function open(secret,id,row){
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(row.nonce),additionalData:enc.encode(id+':'+row.lease)},await keyFor(secret),unb64(row.ciphertext));
 const fields=JSON.parse(dec.decode(raw));if(!validate(fields))throw Error('invalid encrypted draft');return fields;
}
export async function onRequestPost({request,env}){
 if(!env.DB||String(env.RAILWAY_RUNNER_API_KEY||'').length<32)return reply({detail:'Private draft storage unavailable'},503);
 const runner=eq('Bearer '+env.RAILWAY_RUNNER_API_KEY,request.headers.get('Authorization')||'');
 const owner=eq(env.AUTOMATION_PASSWORD,request.headers.get('X-Automation-Password')||'')&&request.headers.get('Origin')===new URL(request.url).origin;
 if(!runner&&!owner)return reply({detail:'Unauthorized'},401);
 let b;try{
  const reader=request.body?.getReader();if(!reader)throw Error();let n=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>48000){await reader.cancel();return reply({detail:'Draft size limit'},413)}chunks.push(value)}
  const all=new Uint8Array(n);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength}b=JSON.parse(dec.decode(all));
 }catch{return reply({detail:'Invalid draft request'},400)}
 if(!b||!uuid(b.task_id))return reply({detail:'Invalid task'},400);
 try{
  const db=env.DB,t=Math.floor(Date.now()/1000);
  if(b.action==='save'&&runner){
   if(Object.keys(b).length!==5||!uuid(b.lease)||!reasons.has(b.reason)||!validate(b.fields)||enc.encode(JSON.stringify(b.fields)).length>40000)return reply({detail:'Invalid draft'},400);
   await db.prepare(schema).run();
   const encrypted=await seal(env.RAILWAY_RUNNER_API_KEY,b.task_id,b.lease,b.fields);
   const r=await db.prepare(`INSERT INTO assistance_drafts(task_id,lease,saved_at,expires_at,nonce,ciphertext)
    SELECT task_id,lease,?,?,?,? FROM event_application_tasks WHERE task_id=? AND lease=? AND (state='ACTION_REQUIRED' OR (state='DRY_RUN_READY' AND outcome='READY_TO_SUBMIT')) AND outcome=? AND launch_started=1 AND stop_requested=0
    ON CONFLICT(task_id) DO UPDATE SET lease=excluded.lease,saved_at=excluded.saved_at,expires_at=excluded.expires_at,nonce=excluded.nonce,ciphertext=excluded.ciphertext RETURNING task_id`).bind(t,t+86400,encrypted.nonce,encrypted.ciphertext,b.task_id,b.lease,b.reason).first();
   // Best effort housekeeping; no other application tables are changed.
   try{await db.prepare('DELETE FROM assistance_drafts WHERE expires_at<=? OR NOT EXISTS(SELECT 1 FROM event_application_tasks t WHERE t.task_id=assistance_drafts.task_id AND (t.state=\'ACTION_REQUIRED\' OR (t.state=\'DRY_RUN_READY\' AND t.outcome=\'READY_TO_SUBMIT\')) AND t.lease=assistance_drafts.lease)').bind(t).run()}catch{}
   return r?reply({saved:true}):reply({detail:'No matching paused application'},409);
  }
  if(b.action==='read'&&owner&&Object.keys(b).length===2){
   // Only a current action-required attempt is visible. No recovery across an
   // uncertain submission or different lease.
   const table=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assistance_drafts'").first();
   if(!table)return reply({available:false});
   const row=await db.prepare("SELECT d.lease,d.saved_at,d.expires_at,d.nonce,d.ciphertext FROM assistance_drafts d JOIN event_application_tasks t ON t.task_id=d.task_id AND t.lease=d.lease WHERE d.task_id=? AND d.expires_at>? AND (t.state='ACTION_REQUIRED' OR (t.state='DRY_RUN_READY' AND t.outcome='READY_TO_SUBMIT')) AND t.stop_requested=0").bind(b.task_id,t).first();
   if(!row)return reply({available:false});
   return reply({available:true,saved_at:row.saved_at,expires_at:row.expires_at,fields:await open(env.RAILWAY_RUNNER_API_KEY,b.task_id,row)});
  }
  return reply({detail:'Unsupported draft operation'},403);
 }catch{return reply({detail:'Private draft unavailable'},503)}
}
