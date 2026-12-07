import {useEffect,useRef,useState} from "react";
import {ErrorBanner,StatusBadge} from "../components/ui";
import {Link} from "react-router-dom";
import "./automation-operations.css";
const PORTALS=["naukri","indeed","linkedin","shine","timesjobs","glassdoor"] as const;
type Portal=typeof PORTALS[number];
const titles:Record<Portal,string>={naukri:"Naukri",indeed:"Indeed",linkedin:"LinkedIn",shine:"Shine",timesjobs:"TimesJobs",glassdoor:"Glassdoor"};
type Task={task_id:string;portal:string;status:string;operation:string;job_ref?:string;error?:string|null};
type EventTask={task_id:string;title:string;company:string;state:string;outcome:string|null;origin:string;target_url:string;stop_requested:boolean;updated_at:number;quarantine_available?:boolean;draft_available?:boolean;profile_platform?:string;live_human_pause?:boolean;retained_browser?:{available:boolean;last_seen:number;expires_at:number;reason:string}|null};
type BatchResult={url:string;state:string;previous_state?:string;outcome?:string|null};
type EventState={dispatch_diagnostic?:null|{counts:Record<string,number>;reasons:string[]};counts?:Record<string,number>;dispatch?:{schema_ready:boolean;continuous_ready:boolean;manual_ready:boolean;active:null|{state:string};used_24h:number|null;daily_limit:number|null};submission?:null|{available:boolean;enabled:boolean;daily_cap:number};available:boolean;reason?:string;manual_enabled:boolean;owner_url_batch_enabled?:boolean;continuous:null|{enabled:boolean;operational:boolean;health:{service:string;state:string;fresh:boolean;detail:string}[]};tasks:EventTask[]};
const reviewReady=(t:EventTask)=>!t.stop_requested&&((t.state==="ACTION_REQUIRED"&&t.outcome==="ATS_REVIEW_READY")||(t.state==="DRY_RUN_READY"&&t.outcome==="READY_TO_SUBMIT"));
const submissionStatus=(t:EventTask)=>t.outcome==="SUBMITTED"?"Submitted — confirmed":t.outcome==="ALREADY_APPLIED"?"Already applied":t.state==="UNKNOWN_OUTCOME"||["SUBMISSION_UNCERTAIN","SUBMISSION_AUTHORIZATION_UNCERTAIN","UNEXPECTED_SUBMISSION"].includes(String(t.outcome))?"Submission unconfirmed — do not retry":reviewReady(t)?"Not submitted — ready for review":t.state==="CLAIMED"||t.state==="QUEUED"?"In progress / queued — no confirmation yet":"No verified submission";
const active=(s:string)=>["queued","running","stopping"].includes(s);
const loopback=["localhost","127.0.0.1","[::1]"].includes(window.location.hostname);
export const isLocalWorkspace=loopback;
const localUrl="http://127.0.0.1:8001";
async function jsonReq<T>(url:string,headers:Record<string,string>,body?:unknown):Promise<T>{
 const r=await fetch(url,{method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json",...headers},cache:"no-store",credentials:"omit",redirect:"error",body:body===undefined?undefined:JSON.stringify(body)});
 let v;try{v=await r.json()}catch{throw Error("Endpoint not available in this deployment");}
 if(!r.ok)throw Object.assign(Error(v.detail||v.error||`HTTP ${r.status}`),{status:r.status});
 return v as T;
}
export default function OperationalControls({password,tasks,native,portalSessions,browserConfigured,browserModeBlocked,nativeModeBlocked,refresh}:{password:string;tasks:Task[];native:Partial<Record<Portal,boolean>>;portalSessions?:Record<string,{saved_at:number}>|null;browserConfigured?:boolean;browserModeBlocked?:boolean;nativeModeBlocked?:boolean;refresh:()=>Promise<void>}){
 const [event,setEvent]=useState<EventState|null>(null),[err,setErr]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [url,setUrl]=useState("");
 const [lastGoodEvent,setLastGoodEvent]=useState<EventState|null>(null);
 const [draft,setDraft]=useState<{task_id:string;saved_at:number;expires_at:number;fields:{label:string;kind:string;value:string}[]}|null>(null);
 async function viewDraft(task_id:string){setBusy(true);setErr("");setDraft(null);try{const result=await jsonReq<{available:boolean;saved_at:number;expires_at:number;fields:{label:string;kind:string;value:string}[]}>("/api/owner/assistance-draft",headers,{action:"read",task_id});if(!result.available){setErr("No saved form-field backup is available for this attempt. For a completed fill-only review, reopen the exact vacancy in a new private preview.");return;}setDraft({task_id,saved_at:result.saved_at,expires_at:result.expires_at,fields:result.fields});}catch(e){setErr(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 const [view,setView]=useState<"Overview"|"Job queue"|"Needs assistance"|"Activity"|"Settings">("Overview");
 const sections=["Overview","Job queue","Needs assistance","Activity","Settings"] as const;
 const [batchResults,setBatchResults]=useState<BatchResult[]>([]),[filter,setFilter]=useState("all"),[updated,setUpdated]=useState<number|null>(null);
 const pendingLoad=useRef(false);const alive=useRef(true);const generation=useRef(0);
 const opening=useRef(false);
 const [maxJobs,setMaxJobs]=useState(1);
 const [submissionCap,setSubmissionCap]=useState(5);
 useEffect(()=>{const cap=event?.submission?.daily_cap;if(typeof cap==="number"&&Number.isInteger(cap)&&cap>=1&&cap<=100)setSubmissionCap(cap);},[event?.submission?.daily_cap]);
 const headers={"X-Automation-Password":password};
 async function load(force=false){if(pendingLoad.current&&!force)return;const version=++generation.current;pendingLoad.current=true;try{const result=await jsonReq<EventState>("/api/owner/event",headers);if(alive.current&&generation.current===version){setEvent(result);if(result.available){setLastGoodEvent(result);setUpdated(Date.now());}}}catch(e){if(alive.current&&generation.current===version){if(e instanceof Error&&[401,403].includes(Number((e as Error & {status?:number}).status))){setLastGoodEvent(null);setDraft(null);setUpdated(null);}setEvent({available:false,manual_enabled:false,continuous:null,tasks:[],reason:e instanceof Error?e.message:String(e)});}}finally{if(generation.current===version)pendingLoad.current=false;}}
 useEffect(()=>{setDraft(null);setLastGoodEvent(null);setEvent(null);setUpdated(null);alive.current=true;void load(true);const id=window.setInterval(()=>{if(!document.hidden)void load();},5000);return()=>{alive.current=false;generation.current++;pendingLoad.current=false;window.clearInterval(id);};},[password]);
 async function act(path:string,body:unknown){
  setBusy(true);setErr("");setMessage("");
  try{const result=await jsonReq<{task_id?:string;state?:string;status?:string;enabled?:boolean}>(path,headers,body);
   setMessage(result.task_id?`Request recorded: ${result.state||result.status||"accepted"}`:result.enabled!==undefined?`Automation ${result.enabled?"start requested":"stop requested"}`:"Request accepted; refresh for outcome");
   await load(true);await refresh();
  }catch(e){setErr(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 async function openInterrupted(taskId:string,nativeRun=false){
  setBusy(true);setErr("");
  // Reserve the tab synchronously on the owner's click; fall back to same-tab
  // navigation only when the browser blocks the popup.
  const tab=window.open("about:blank","_blank");
  if(tab)tab.opener=null;
  try{
   const result=await jsonReq<{url:string;expires_in:number;mode:string}>(nativeRun?"/api/owner/portal":"/api/owner/intervention",headers,nativeRun?{action:"native_intervention",portal:"naukri",task_id:taskId}:{task_id:taskId});
   const u=new URL(result.url);
   if(result.mode!=="live_intervention"||u.origin!=="https://autonomous-career-agent-private-data-production.up.railway.app"||u.pathname!=="/workspace/"||u.search||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash))throw Error("Invalid private intervention link");
   if(tab)tab.location.replace(u.href);else window.location.assign(u.href);
  }catch(e){tab?.close();setErr(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 async function watchBrowser(){
  setBusy(true);setErr("");
  const tab=window.open("about:blank","_blank");
  if(tab)tab.opener=null;
  try{
   const result=await jsonReq<{url:string;mode:string;expires_in:number}>("/api/owner/observe",headers,{});
   const u=new URL(result.url);
   if(result.mode!=="live_observer"||u.origin!=="https://autonomous-career-agent-private-data-production.up.railway.app"||u.pathname!=="/workspace/"||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash))throw Error("Invalid observer link");
   if(tab)tab.location.replace(u.href);else window.location.assign(u.href);
  }catch(e){tab?.close();setErr(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 async function openPortalBrowser(portal:Portal){
  if(opening.current||busy)return;
  opening.current=true;setBusy(true);setErr("");setMessage("");
  const tab=window.open("about:blank","_blank");
  if(tab)tab.opener=null;
  try{
   const result=await jsonReq<{url:string;mode:string;expires_in:number}>("/api/owner/browser-workspace",headers,{portal,login_only:true});
   const u=new URL(result.url);
   if(result.mode!=="login_only"||u.origin!=="https://autonomous-career-agent-private-data-production.up.railway.app"||u.pathname!=="/workspace/"||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash)||!Number.isInteger(result.expires_in)||result.expires_in<1||result.expires_in>60)throw Error("Invalid private portal browser ticket");
   setMessage(titles[portal]+" login-only cloud Chrome authorized. Sign in and save login inside the browser. Existing autonomous execution is not stopped.");
   if(tab)tab.location.replace(u.href);else window.location.assign(u.href);
  }catch(e){tab?.close();setErr(e instanceof Error?e.message:String(e));}
  finally{opening.current=false;setBusy(false);}
 }
 const c=event?.continuous;const dispatch=event?.dispatch;
 const blockers=(event?.dispatch_diagnostic?.reasons||[]).filter(r=>!['NO_READY_VACANCY','CONTINUOUS_STOPPED','APPLICATION_CLAIMED','DISPATCH_ACTIVE'].includes(r));
 const blockerLabels:Record<string,string>={UNKNOWN_APPLICATION_OUTCOME:'An earlier application has an unconfirmed outcome',EXPIRED_APPLICATION_LEASE:'An application lease expired',NATIVE_EXECUTION_ACTIVE:'A native portal execution owns the browser lane',VISIBLE_EXECUTION_ACTIVE:'A browser preview owns the execution lane',PREVIOUS_WORKER_FINISHING:'Waiting for the previous worker to finish',DAILY_DISPATCH_LIMIT_REACHED:'Rolling 24-hour execution limit reached',MANUAL_QUEUE_NOT_READY:'A manual URL is not ready for execution',DISPATCH_NOT_CONFIGURED:'Cloud dispatch is not configured'};
 const counts=event?.available?event.counts:undefined;
 const n=(...states:string[])=>counts?states.reduce((sum,s)=>sum+(counts[s]||0),0):"—";
 const current=event?.tasks.find(t=>t.state==="CLAIMED");
 const nativeCurrent=tasks.find(t=>t.job_ref==='railway-native-naukri'&&active(t.status));
 const nativeAssistance=tasks.filter(t=>t.job_ref==='railway-native-naukri'&&String(t.error||'').match(/^NATIVE_(PAUSE|RETAINED):/));
 const displayEvent=event?.available?event:lastGoodEvent;
 const stale=!event?.available&&!!lastGoodEvent;
 const displayCurrent=displayEvent?.tasks.find(t=>t.state==="CLAIMED");
 const history=(displayEvent?.tasks||[]).filter(t=>filter==="all"||filter==="attention"&&!reviewReady(t)&&["ACTION_REQUIRED","UNKNOWN_OUTCOME","BLOCKED"].includes(t.state)||filter==="DRY_RUN_READY"&&reviewReady(t)||filter!=="DRY_RUN_READY"&&filter===t.state);
 const status=!event?.available?"Not connected":dispatch?.active?.state==="blocked"?("Finishing previous execution"):current?"Running":c?.enabled&&blockers.length?"Execution blocked":c?.enabled?dispatch?.continuous_ready?"Waiting for next eligible job":"Start requested — dispatch disabled":dispatch?.active?"Dispatch in progress":"Stopped";
 const urlQueueReady=event?.available===true&&event.owner_url_batch_enabled===true&&dispatch?.manual_ready===true;
 async function launchExactUrl(submit=false){
  if(opening.current||busy||!url.trim())return;
  if(!urlQueueReady){setErr("Cloud URL queue unavailable. No browser opened and no application started.");return;}
  const urls=url.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(urls.length>20){setErr("A batch supports at most 20 URLs.");return;}
  if(submit&&!event?.submission?.enabled){setErr("Enable verified submission in Master automation controls first.");return;}
  if(!window.confirm(submit?"Authorize the cloud engine to tailor your resume, fill and submit these exact supported vacancies?":"Queue these exact vacancies for cloud filling? Final submission remains disabled."))return;
  opening.current=true;setBusy(true);setErr("");setMessage("");
  try{const result=await jsonReq<{queued:number;results?:BatchResult[];dispatch?:{status:string}}>("/api/owner/event",headers,{action:"enqueue_url_batch",urls,...(submit?{confirm_submit:true}:{confirm_fill_only:true})});setBatchResults(result.results||[]);setMessage(`${result.queued} URL(s) queued · dispatch: ${result.dispatch?.status||"not started"}.`);await load(true);}catch(e){setErr(e instanceof Error?e.message:String(e));}finally{opening.current=false;setBusy(false);}
 }
 async function launchSingleVisiblePreview(exactTarget?:string){
  if(opening.current||busy||!event?.available||c?.enabled||dispatch?.active||event.tasks.some(t=>["QUEUED","CLAIMED","UNKNOWN_OUTCOME"].includes(t.state))||browserConfigured!==true||browserModeBlocked===true)return;
  const requested=exactTarget??url;
  if(requested.split(/\r?\n/).filter(v=>v.trim()).length!==1){setErr("Enter exactly one approved ATS vacancy for the interactive preview.");return;}
  const target=requested.trim();
  if(!window.confirm("Verify and open this exact vacancy in a NEW private cloud browser? When an exact encrypted recovery checkpoint is available, the engine attempts to restore its fields and attachment before filling. Otherwise it is a fresh preview. Never continue if you already submitted manually. Final submission remains manual."))return;
  opening.current=true;setBusy(true);setErr("");setMessage("");
  const tab=window.open("about:blank","_blank");
  if(tab)tab.opener=null;
  try{
   const result=await jsonReq<{url:string;expires_in:number;mode:string}>("/api/owner/browser-workspace",headers,{portal:"blank",job_url:target});
   const u=new URL(result.url);
   if(result.mode!=="exact_fill_only"||u.origin!=="https://autonomous-career-agent-private-data-production.up.railway.app"||u.pathname!=="/workspace/"||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{40,100}$/.test(u.hash))throw Error("Invalid private browser ticket; no application confirmed");
   setMessage("Interactive single-vacancy preview authorized. Keep the private browser connected for this explicit preview. This is separate from the cloud URL queue.");
   if(tab)tab.location.replace(u.href);else window.location.assign(u.href);
  }catch(e){tab?.close();setErr(e instanceof Error?e.message:String(e));}
  finally{opening.current=false;setBusy(false);}
 }
 const reviewed=reviewReady;
 const parkedChallenge=(t:EventTask)=>t.state==="ACTION_REQUIRED"&&["CAPTCHA_REQUIRED","LOGIN_REQUIRED","AUTH_REQUIRED","OTP_REQUIRED","HUMAN_VERIFICATION_REQUIRED","AUTH_MANUAL_REQUIRED","HUMAN_VERIFICATION","SECURITY_CHECK","QUESTION_UNRESOLVED"].includes(String(t.outcome))&&!t.stop_requested;
 useEffect(()=>{if(draft&&(draft.expires_at<=Date.now()/1000||(event?.available&&!event.tasks.some(t=>t.task_id===draft.task_id&&t.draft_available&&(parkedChallenge(t)||reviewed(t))))))setDraft(null);},[draft,event]);
 const actionRequired=displayEvent?.tasks.filter(t=>["ACTION_REQUIRED","UNKNOWN_OUTCOME","BLOCKED"].includes(t.state)&&t.outcome!=="SUBMITTED"||t.live_human_pause||reviewed(t)||t.retained_browser?.available)||[];
 return <div className="automation-ops ops-workspace">
 <aside className="ops-sidebar" aria-label="Cloud workspace navigation"><div className="ops-brand"><strong>CareerAgent <span>Cloud</span></strong><small>Cloud workspace</small></div><nav>{sections.map(section=><button type="button" key={section} aria-current={view===section?"page":undefined} onClick={()=>setView(section)}>{section}{section==="Needs assistance"&&actionRequired.length+nativeAssistance.length>0?<span className="ops-nav-count">{actionRequired.length+nativeAssistance.length}</span>:null}</button>)}</nav><small className="ops-sidebar-foot">No local browser required</small></aside><main className="ops-content"><header className="ops-workspace-heading"><div><span className="ops-eyebrow">PRIVATE CLOUD WORKSPACE</span><h1>{view}</h1></div><StatusBadge status={status}/></header>
 {err&&<ErrorBanner message={err}/>}
 {message&&<p role="status">{message}</p>}
 {stale&&<p role="status" className="ops-warning">Live status temporarily unavailable. Showing last verified application history from {updated?new Date(updated).toLocaleTimeString():"the previous refresh"}. Browser and submission controls require a fresh connection.</p>}
 <section className="ops-overview reference-panel" hidden={view!=="Overview"}>
 <div className="ops-title"><div><span className="ops-eyebrow">CLOUD OPERATIONS</span><h2>Autonomous CareerAgent</h2><p>Discover, match, tailor, fill and submit eligible supported vacancies in the cloud.</p></div><StatusBadge status={status}/></div>
 <div className="ops-metrics">{[["Queued",n("QUEUED")],["Running",n("CLAIMED")],["Review ready",n("DRY_RUN_READY")],["Submitted",n("SUBMITTED")],["Needs attention",n("ACTION_REQUIRED","UNKNOWN_OUTCOME","BLOCKED")]].map(([label,value])=><div className="ops-metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
 <div className="ops-current"><div><span className="ops-eyebrow">CURRENT JOB</span><strong>{displayCurrent?`${displayCurrent.title} · ${displayCurrent.company}`:stale?"Current job not verified":dispatch?.active?"Dispatch "+dispatch.active.state:"No active application"}</strong><p>{displayCurrent?(displayCurrent.outcome||c?.health?.find(h=>h.service==="worker"&&h.fresh&&h.state==="BUSY")?.detail||"Worker has claimed the job; detailed form steps are not reported yet."):"Counts are from the execution ledger, not estimated progress."}</p></div><button className="my-btn" type="button" disabled={busy||(!current&&!nativeCurrent)||stale} onClick={()=>void watchBrowser()}>Open current running tab</button></div>
 <div className="ops-current"><div><span className="ops-eyebrow">SAVED APPLICATIONS</span><strong>{displayEvent?.tasks.filter(t=>t.draft_available||t.retained_browser?.available).length??0} {stale?"last reported":"reported"} browser / form backups</strong><p>Open Activity for the original browser, saved form fields and exact vacancy status. Expired browsers cannot be recreated as the original.</p></div><button className="my-btn" onClick={()=>{setFilter("all");setView("Activity");}}>View current and saved applications</button></div>
 <div className="ops-readiness"><span>Discovery: {c?.health?.find(h=>h.service==="discovery")?.fresh?"Heartbeat received":"No fresh heartbeat"}</span><span>Dispatch: {dispatch?.continuous_ready?"Configured":"Disabled / unavailable"}</span><span>24-hour runs: {dispatch?.used_24h??"—"} / {dispatch?.daily_limit??"—"}</span><span>Updated: {updated?new Date(updated).toLocaleTimeString():"—"}</span></div>
 <div className="ops-source-list"><strong>Sources and execution readiness</strong><div><span>Employer ATS · {dispatch?.continuous_ready?"Configured":"Not configured"}</span><span>Naukri · {native.naukri?"Ready":"Not verified"}</span><span>LinkedIn · {native.linkedin?"Ready":"Not verified"}</span><span>Indeed · {native.indeed?"Ready":"Not verified"}</span><span>Gmail · deferred</span></div></div>
 <div className="ops-links"><Link to="/resume-match">Upload resume</Link><Link to="/resume-tailoring">Tailor resume</Link><Link to="/applications">Applications</Link></div>
 </section>
 <section className="reference-panel ops-section" hidden={view!=="Overview"}>
 <div className="ops-title"><h2>Master automation controls</h2><StatusBadge status={c?.enabled?"ON requested":"OFF"}/></div>
 {blockers.length>0&&<div className="ops-warning" role="status"><strong>Execution blockers</strong><ul>{blockers.map(r=><li key={r}>{blockerLabels[r]||r}</li>)}</ul><p>These are live ledger checks, not estimated progress.</p></div>}
 {event?.dispatch_diagnostic&&<p>Ready discovered jobs: {event.dispatch_diagnostic.counts.continuous_ready??"—"} · Ready manual jobs: {event.dispatch_diagnostic.counts.manual_ready??"—"} · Uncertain outcomes: {event.dispatch_diagnostic.counts.unknown_outcomes??"—"}</p>}
 {!dispatch?.continuous_ready&&<p className="ops-warning">Automatic dispatch is not configured in production. Cloud execution cannot start until the production dispatcher is configured.</p>}
 {dispatch?.active?.state==="blocked"&&<p className="ops-warning">The previous worker is being checked automatically. A failed or uncertain application is isolated to its vacancy so other eligible jobs can continue.</p>}
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
 <button className="my-btn dark" disabled={busy||!event?.available||!dispatch?.continuous_ready||!event.submission?.available||c?.enabled===true&&event.submission.enabled} onClick={()=>{if(window.confirm("Start autonomous cloud discovery, resume tailoring, form filling and verified submission for eligible supported jobs, up to the selected daily limit?"))void act("/api/owner/event",{action:"start_master",confirm_submit:true,daily_cap:submissionCap});}}>Start cloud automation</button>
 <button className="my-btn" disabled={busy||!event?.available||(!c?.enabled&&!event.submission?.enabled&&!dispatch?.active&&!event.tasks.some(t=>["QUEUED","CLAIMED"].includes(t.state)&&t.origin==="manual"))} onClick={()=>void act("/api/owner/event",{action:"stop_master"})}>Stop cloud automation</button>
 </div>
 {event?.submission?.available&&<div style={{marginTop:12}}><strong>Verified automatic submission</strong><p>{event.submission.enabled?"Enabled":"Disabled"} — independently verified Ashby, Lever and Greenhouse jobs only, including explicitly authorized URL queue jobs. Requires a tailored resume, exact form checks and a confirmed receipt. Other routes stay fill-only.</p><label>Daily application limit <select value={submissionCap} onChange={e=>setSubmissionCap(Number(e.target.value))}>{[1,2,3,4,5,10,25,50,100].map(n=><option key={n}>{n}</option>)}</select></label><button className="my-btn dark" disabled={busy||event.submission.enabled} onClick={()=>{if(window.confirm("Authorize the existing engine to submit independently verified eligible jobs, up to the selected limit, using your verified profile and tailored resume?"))void act("/api/submission-intent",{action:"set_policy",enabled:true,daily_cap:submissionCap,confirm:true});}}>Enable submission</button><button className="my-btn" disabled={busy||!event.submission.enabled} onClick={()=>void act("/api/submission-intent",{action:"set_policy",enabled:false,daily_cap:submissionCap,confirm:true})}>Disable submission</button></div>}
 <p>Live Chrome is optional; closing its viewer does not stop an autonomous task.</p>
 {!event?.submission?.available&&<p className="ops-warning">Automatic submission is unavailable in the current deployment. Start requires the production submission configuration.</p>}
 <p>{event?.reason||"Stop disables new autonomous dispatches and automatic submission. Portal login-only sessions remain separate."}</p>
 {c?.health?.map(h=><p key={h.service}>{h.service}: {h.state}{h.fresh?"":" (stale)"} — {h.detail}</p>)}
 </section>
 <section className="reference-panel ops-section" hidden={view!=="Job queue"}>
 <div className="ops-title"><h2>Apply by URL</h2><StatusBadge status={urlQueueReady?"Queue configured":"Cloud queue unavailable"}/></div>
 <p>Paste public HTTPS employer or ATS vacancies, one per line. Jobs enter the existing cloud queue in order. The browser viewer opens only on request. Select fill-only or authorized submission for supported registered ATS vacancies.</p>
 {!urlQueueReady&&<p className="ops-warning" role="status">Cloud URL dispatch is unavailable. URLs can be entered, but starting is disabled until the cloud queue is configured. No interactive browser will be launched as a fallback.</p>}
 <form onSubmit={e=>{e.preventDefault();void launchExactUrl();}}>
 <label>Exact application URL<textarea required rows={5} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://employer.com/careers/job/123" style={{display:"block",width:"100%",padding:8,marginBottom:8}}/></label>
 <button className="my-btn dark" disabled={busy||!url.trim()||!urlQueueReady}>{busy?"Requesting…":"Queue URLs (fill only)"}</button> <button className="my-btn dark" type="button" disabled={busy||!url.trim()||!urlQueueReady||!event?.submission?.enabled} onClick={()=>void launchExactUrl(true)}>Start cloud execution (submit)</button>
 {!event?.submission?.enabled&&<p>Enable verified submission under Master automation controls to submit selected ATS vacancies.</p>}
 <p>Previously attempted and uncertain vacancies are protected against duplicate execution. Native portal links remain unavailable for autonomous execution until their integration is verified.</p>
 </form><details><summary>Interactive single-vacancy preview</summary><p>Separate optional browser-assisted fill for an active approved Ashby, Lever or Greenhouse vacancy. No automatic submission. A previous completed fill-only review may be reopened in a fresh browser; uncertain submissions remain blocked. The discovery score is not required for a selected vacancy.</p><button className="my-btn" type="button" disabled={busy||!event?.available||c?.enabled===true||Boolean(dispatch?.active)||Boolean(event?.tasks.some(t=>["QUEUED","CLAIMED","UNKNOWN_OUTCOME"].includes(t.state)))||browserConfigured!==true||browserModeBlocked===true||url.split(/\r?\n/).filter(v=>v.trim()).length!==1} onClick={()=>void launchSingleVisiblePreview()}>Open single vacancy preview</button></details>{batchResults.length>0&&<div className="ops-batch" aria-label="Batch results">{batchResults.map((r,i)=><div key={`${i}:${r.url}`}><span className="ops-url">{r.url}</span><StatusBadge status={r.state}/>{r.outcome&&<small>{r.outcome}</small>}{r.state==="PREVIOUS_ATTEMPT"&&r.outcome==="ATS_REVIEW_READY"&&<small>Previously filled, not a confirmed submission. Use the single-vacancy preview with this URL to reopen for review.</small>}{r.state==="PREVIOUS_ATTEMPT"&&r.outcome==="SUBMISSION_UNCERTAIN"&&<small>Submission outcome uncertain. Do not retry this vacancy.</small>}</div>)}</div>}</section>
 <section className="reference-panel ops-section" aria-label="Individual portal controls" hidden={view!=="Settings"}>
 <div className="ops-title"><div><h2>Individual portal controls</h2><p>Use the existing remote Chrome from any device. Saved login state is not proof of an authenticated session.</p></div></div>
 {nativeModeBlocked&&<p className="ops-warning">Naukri uses the shared Railway lane when configured. Other legacy native runners remain locked while the ATS gateway is enabled.</p>}
 {browserConfigured===false&&<p className="ops-warning">Private browser credentials or the event gateway are not configured.</p>}
 {browserModeBlocked&&<p className="ops-warning">Private manual browser access is locked while native execution mode is enabled.</p>}
 <p>Portal sign-ins use a separate login-only browser, even while ATS automation is enabled. If cloud browser capacity is exhausted, the server will ask you to retry after an active session closes.</p>
 <label>Cloud limit per run <select value={maxJobs} onChange={e=>setMaxJobs(Number(e.target.value))}>{[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label>
 <div className="ops-portals">{PORTALS.map(p=>{const task=tasks.find(t=>t.portal===p&&active(t.status));const saved=portalSessions?.[p]?.saved_at;const blocked=busy||!event?.available||browserConfigured!==true||browserModeBlocked===true||tasks.some(t=>active(t.status));return <article className="ops-portal" key={p} aria-label={titles[p]+" portal controls"}>
  <div className="ops-title"><strong>{titles[p]}</strong><StatusBadge status={task?.status||(native[p]?"Native configured":"Native not verified")}/></div>
  <p>{saved?"Encrypted login saved "+new Date(saved*1000).toLocaleString():portalSessions==null?"Saved login status unavailable":"No saved cloud login recorded"}</p>
  <div className="ops-portal-actions"><button className="my-btn dark" disabled={blocked} onClick={()=>void openPortalBrowser(p)}>Open {titles[p]} cloud browser</button>
  <button className="my-btn" disabled={busy||!native[p]||tasks.some(t=>active(t.status))} onClick={()=>{if(window.confirm(`Start the existing ${titles[p]} cloud runner for up to ${maxJobs} job(s)? This may submit real applications.`))void act("/api/owner/portal",{action:"start",portal:p,max_jobs:maxJobs,confirm_submission:true});}}>Start native automation</button>
  <button className="my-btn" disabled={busy||!task||task.status==="stopping"} onClick={()=>{if(task&&window.confirm(`Stop only ${titles[p]}?`))void act("/api/owner/portal",{action:"stop",portal:p,task_id:task.task_id});}}>Stop</button></div>
  <small>{p==="indeed"?"Use manual cloud browser for verification and applications.":p==="linkedin"?"Use manual browser for portal access; unattended automation requires an authorized integration.":"Manual cloud browser is separate from the existing unattended runner."}</small>
 </article>})}</div>
 <p>Login-only cloud browser: mouse and keyboard, sign-in and session saving. It cannot dispatch an application. Use Save login in Chrome and then refresh this page. No laptop or local CDP is required. Native automation buttons reflect actual controller readiness; opening Chrome alone does not start the native agent.</p>
 <details><summary>Local fallback</summary><p><a href={localUrl+"/#/recruiters"} target="_blank" rel="noreferrer">Open original local controls</a> (requires your laptop).</p></details>
 </section>
 <section className="reference-panel" style={{marginBottom:16}} hidden={view!=="Needs assistance"}><h2>Action required</h2>{nativeAssistance.map(t=><article key={t.task_id}><strong>Naukri — original browser</strong><p>{t.error?.startsWith("NATIVE_PAUSE:")?"Manual verification required. Complete the challenge in the original tab; do not submit manually.":"Original desktop retained for inspection only. Do not retry an uncertain vacancy."}</p><button className="my-btn dark" disabled={busy} onClick={()=>void openInterrupted(t.task_id,true)}>Open original Naukri browser</button>{t.error?.startsWith("NATIVE_PAUSE:")&&<button className="my-btn" disabled={busy} onClick={()=>{if(window.confirm("I completed verification in the original tab and did not submit."))void act("/api/owner/portal",{action:"native_resume",portal:"naukri",task_id:t.task_id,confirm_no_submission:true});}}>Resume verified Naukri tab</button>}</article>)}<p>Live verification uses the original remote tab. Open the private interruption link only when assistance is required. Do not submit during a fill-only run.</p>
 <fieldset disabled={stale} style={{border:0,padding:0,margin:0,minWidth:0}}>{actionRequired.length===0?<p>{event?.available?"No event task needs review.":"Event queue not connected."}</p>:actionRequired.map(t=><article key={t.task_id}><strong>{t.title} — {t.company}</strong><p><strong>{submissionStatus(t)}</strong> · {t.retained_browser?.available?"Original browser available":t.draft_available?"Saved fields available":"No verified retained browser or draft"}</p><p>{t.outcome==="RESUME_TAILORING_REQUIRED"?"Tailored PDF generation failed before form filling. No filled form or retained application is available for this attempt.":t.state==="UNKNOWN_OUTCOME"?"Execution outcome is uncertain. Do not retry or submit this vacancy. Open the original browser if available.":`${t.outcome||t.state}. Opening the vacancy is not same-tab continuation.`}</p>{/^https:\/\//.test(t.target_url)&&<a href={t.target_url} target="_blank" rel="noreferrer">Review vacancy</a>}{reviewed(t)&&<div className="ops-action"><p>Filling completed without submission. Open the original retained form when available. An exact-vacancy preview attempts replay of a verified saved field and resume checkpoint when present; otherwise it starts a fresh fill. Check workflow logs for verified replay.</p><p>{t.retained_browser?.available?`Original filled application retained · expires ${new Date(t.retained_browser.expires_at*1000).toLocaleTimeString()}`:"Original browser not currently verified alive. Saved answers may still be available."}</p><button className="my-btn dark" disabled={busy||!t.retained_browser?.available} onClick={()=>void openInterrupted(t.task_id)}>Open original application</button> <button className="my-btn dark" disabled={busy||!t.retained_browser?.available||t.retained_browser?.reason==='BROWSER_RECOVERY_REQUIRED'||!event?.submission?.enabled} onClick={()=>{if(window.confirm("Authorize CareerAgent to verify and submit this exact retained application. Continue only if you have not already submitted it."))void act("/api/owner/event",{action:"resume_parked",task_id:t.task_id,confirm_no_submission:true,confirm_submit:true});}}>Continue original and submit</button> <button className="my-btn" disabled={busy||c?.enabled===true||Boolean(dispatch?.active)||Boolean(event?.tasks.some(x=>["QUEUED","CLAIMED","UNKNOWN_OUTCOME"].includes(x.state)))||browserConfigured!==true||browserModeBlocked===true} onClick={()=>void launchSingleVisiblePreview(t.target_url)}>Reopen application preview</button> <button className="my-btn" disabled={busy} onClick={()=>void viewDraft(t.task_id)}>{t.draft_available?"View saved state":"Check for saved state"}</button>{draft?.task_id===t.task_id&&<div className="ops-saved-draft"><div className="ops-title"><strong>Saved form fields — backup only</strong><button className="my-btn" onClick={()=>setDraft(null)}>Hide private draft</button></div><p>Captured {new Date(draft.saved_at*1000).toLocaleString()}. This is not a live browser or submission receipt.</p><table className="my-table"><tbody>{draft.fields.map((field,i)=><tr key={i}><th>{field.label}</th><td style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{field.value}</td></tr>)}</tbody></table></div>}</div>}{parkedChallenge(t)&&t.retained_browser?.reason!=='BROWSER_RECOVERY_REQUIRED'&&<div className="ops-action"><p>{t.retained_browser?.available?`Original browser verified alive · last checked ${new Date(t.retained_browser.last_seen*1000).toLocaleTimeString()} · scheduled expiry ${new Date(t.retained_browser.expires_at*1000).toLocaleTimeString()}`:t.retained_browser?"Original browser not currently verified alive. Do not restart or submit until the exact browser is confirmed.":"Original browser availability not yet reported; opening checks the live session."}</p><button className="my-btn dark" disabled={busy} onClick={()=>void openInterrupted(t.task_id)}>Open retained original browser</button> <button className="my-btn" disabled={busy} onClick={()=>void viewDraft(t.task_id)}>{t.draft_available?"View saved form draft":"Check for saved form draft"}</button>{draft?.task_id===t.task_id&&<div className="ops-saved-draft"><div className="ops-title"><strong>Saved form fields — backup only</strong><button className="my-btn" onClick={()=>setDraft(null)}>Hide private draft</button></div><p>Captured {new Date(draft.saved_at*1000).toLocaleString()}. This is not the original browser; files and CAPTCHA must be handled again if the original session is lost. No retry or submission was started.</p><table className="my-table"><tbody>{draft.fields.map((field,i)=><tr key={i}><th>{field.label}</th><td style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{field.value}</td></tr>)}</tbody></table></div>}<p>Complete the missing answer or verification in the original tab, then resume here. Do not submit manually while automation owns the application. Hosting restarts may expire the original browser.</p><button className="my-btn" disabled={busy} onClick={()=>{if(window.confirm("I completed the missing answers or verification in the original vacancy and did not submit."))void act("/api/owner/event",{action:"resume_parked",task_id:t.task_id,confirm_no_submission:true,confirm_submit:false});}}>Resume filling</button> <button className="my-btn dark" disabled={busy||!event?.submission?.enabled} onClick={()=>{if(window.confirm("I completed the missing answers or verification without submitting. Authorize CareerAgent to finish and submit this exact supported vacancy."))void act("/api/owner/event",{action:"resume_parked",task_id:t.task_id,confirm_no_submission:true,confirm_submit:true});}}>Resume and submit</button></div>}{t.live_human_pause&&<div style={{border:"1px solid var(--border, #888)",padding:10,marginTop:8}}><p><strong>Manual verification window is open.</strong> Automation is paused and the worker retains its lease.</p><button className="my-btn dark" disabled={busy} onClick={()=>void openInterrupted(t.task_id)}>Open interrupted browser</button><p>Complete CAPTCHA, OTP or login in the existing tab. Return to the original vacancy, then resume. If already connected, use the existing private Chrome tab.</p><button className="my-btn dark" disabled={busy} onClick={()=>{if(window.confirm("I completed verification manually, returned to the original vacancy, and did not submit an application."))void act("/api/owner/event",{action:"confirm_human_resume",task_id:t.task_id,pause_reason:String(t.outcome).replace("HUMAN_PAUSE:",""),verified:true,confirm_no_submission:true});}}>Resume verified live tab</button><p>Limited to the current bounded Railway run. If the browser closes or the pause expires, same-tab continuation is not available.</p></div>}{t.retained_browser?.available&&(t.retained_browser.reason==='BROWSER_RECOVERY_REQUIRED'||t.outcome==='SUBMISSION_UNCERTAIN')&&<div className="ops-action"><p>Original desktop retained for inspection. No automatic replay or second Submit is authorized.</p><button className="my-btn dark" disabled={busy} onClick={()=>void openInterrupted(t.task_id)}>Open original saved browser</button></div>}{t.quarantine_available&&<p><button className="my-btn" disabled={busy} onClick={()=>{if(window.confirm("Only continue after verifying the original worker has terminated. Permanently block this vacancy from automated retries; keep its outcome uncertain and preserve its history. This does not confirm an application was submitted or not submitted."))void act("/api/owner/event",{action:"quarantine_uncertain",task_id:t.task_id,expected_updated_at:t.updated_at,worker_terminated:true,confirm_no_retry:true});}}>Quarantine failed vacancy (no retry)</button></p>}</article>)}</fieldset>
 <p>An interrupted browser may be retained independently for up to eight hours while later jobs run. A closed, expired or restarted host requires manual review; the original tab is never silently recreated. The intervention link is short-lived, single-use and requires owner authentication; no public debugging port is exposed.</p></section>
 <section className="reference-panel ops-section" hidden={view!=="Activity"&&view!=="Job queue"}><div className="ops-title"><h2>Application execution history</h2><label>Filter <select aria-label="Filter application history" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All recent jobs</option><option value="QUEUED">Queued</option><option value="CLAIMED">Running</option><option value="DRY_RUN_READY">Review ready</option><option value="SUBMITTED">Submitted</option><option value="attention">Needs attention</option></select></label></div><p>Latest 100 records. Overview totals include the entire ledger.</p>
 {!displayEvent?.available?<p>Event queue not connected.</p>:history.length===0?<p>No matching recent tasks.</p>:<div style={{display:"grid",gap:12}}>{history.map(t=>{
   const live=t.state==="CLAIMED"&&!t.stop_requested;
   const retained=t.retained_browser?.available===true&&t.retained_browser.expires_at>Date.now()/1000&&(!t.stop_requested||t.outcome==='SUBMISSION_UNCERTAIN'||t.retained_browser?.reason==='BROWSER_RECOVERY_REQUIRED');
   const hasDraft=t.draft_available===true&&!t.stop_requested;
   const canResume=(reviewed(t)||parkedChallenge(t))&&retained&&t.retained_browser?.reason!=='BROWSER_RECOVERY_REQUIRED';
   const stage=t.outcome==="QUESTION_UNRESOLVED"?"Required application question needs your answer. Original form is only available if retained below.":t.outcome==="ATS_SCOPE_UNRESOLVED"?"Stopped at ATS scope verification. No verified filled application or submission.":t.outcome==="RESUME_TAILORING_REQUIRED"?"Stopped before form filling: tailored resume unavailable.":t.state==="UNKNOWN_OUTCOME"?"Outcome uncertain. Do not retry or submit this vacancy.":t.live_human_pause?"Paused for manual verification in the original browser.":reviewed(t)?"Form reached review; final submission is not confirmed.":live?(current?.task_id===t.task_id?c?.health?.find(h=>h.service==="worker"&&h.fresh&&h.state==="BUSY")?.detail||"Worker claimed this vacancy; detailed form steps not yet available.":"Worker claimed this vacancy."):"";
   return <article key={t.task_id} style={{border:"1px solid var(--border, #888)",borderRadius:8,padding:12,minWidth:0}} aria-label={t.title+" activity"}>
    <div className="ops-title"><div style={{minWidth:0}}><strong>{t.title} — {t.company}</strong><p style={{margin:"4px 0"}}>{t.origin} · {new Date(t.updated_at*1000).toLocaleString()}</p></div><StatusBadge status={t.state}/></div>
    <p><strong>{submissionStatus(t)}</strong>{t.outcome&&<> · {t.outcome}</>}</p>
    {stage&&<p>{stage}</p>}
    <p><strong>Original browser:</strong> {retained?(stale?"Last reported available":"Available"):t.live_human_pause?"Live pause reported; check original browser":live?"Running; check live observer":"Not available / not verified"} · <strong>Saved form:</strong> {hasDraft?(stale?"Last reported available":"Available"):"Not available"}</p>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
     {/^https:\/\//.test(t.target_url)&&<a className="my-btn" href={t.target_url} target="_blank" rel="noreferrer">Open vacancy</a>}
     {live&&current?.task_id===t.task_id&&<button className="my-btn" disabled={busy} onClick={()=>void watchBrowser()}>Open current running browser</button>}
     <button className="my-btn" disabled={busy||stale||(!retained&&!t.live_human_pause)} onClick={()=>void openInterrupted(t.task_id)}>Open original saved browser</button>
     <button className="my-btn" disabled={busy||stale||!hasDraft} onClick={()=>void viewDraft(t.task_id)}>View saved form state</button>
     {canResume&&<button className="my-btn dark" disabled={busy||stale||!event?.submission?.enabled} onClick={()=>{if(window.confirm("Authorize finishing and submitting this exact retained application only if you have not already submitted it."))void act("/api/owner/event",{action:"resume_parked",task_id:t.task_id,confirm_no_submission:true,confirm_submit:true});}}>Continue original and submit</button>}
     {(reviewed(t)||parkedChallenge(t)||t.live_human_pause||t.state==="BLOCKED"||t.state==="UNKNOWN_OUTCOME")&&<button className="my-btn" onClick={()=>setView("Needs assistance")}>Needs assistance</button>}
     {["QUEUED","CLAIMED"].includes(t.state)&&!t.stop_requested&&<button className="my-btn" disabled={busy||stale} onClick={()=>void act("/api/owner/event",{action:"cancel",task_id:t.task_id})}>Stop</button>}
    </div>
    {draft?.task_id===t.task_id&&<div className="ops-saved-draft"><div className="ops-title"><strong>Saved form fields — backup only</strong><button className="my-btn" onClick={()=>setDraft(null)}>Hide private draft</button></div><p>Captured {new Date(draft.saved_at*1000).toLocaleString()}. Not a live browser or submission receipt.</p><table className="my-table"><tbody>{draft.fields.map((field,i)=><tr key={i}><th>{field.label}</th><td style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{field.value}</td></tr>)}</tbody></table></div>}
   </article>
  })}</div>}
 </section>
 </main></div>;
}
type LocalState={runs?:Record<string,{status:string;human_verification?:boolean}>;portals?:string[]};
type CDP=Record<string,{connected:boolean;port:number}>;
export function LocalAutomation(){
 const [key,setKey]=useState(""),[status,setStatus]=useState<LocalState|null>(null),[cdp,setCDP]=useState<CDP|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const base=window.location.port==="8001"?"":localUrl;
 const headers:Record<string,string>=key?{"X-API-Key":key}:{};
 async function refresh(){try{const [s,c]=await Promise.all([jsonReq<LocalState>(base+"/api/automation/status",headers),jsonReq<CDP>(base+"/api/cdp/status",headers)]);setStatus(s);setCDP(c);setError("");}catch(e){setStatus(null);setCDP(null);setError(e instanceof Error?e.message:String(e));}}
 async function action(p:Portal,what:"start"|"stop"|"launch"|"capture"|"continue"){
  if(what==="start"&&!window.confirm(`Start your existing local ${titles[p]} engine? It may submit applications according to local configuration.`))return;
  if(what==="capture"&&!window.confirm("Capture this signed-in session and encrypt locally using your existing private-bundle key? Cloud import is a separate step."))return;
  const endpoint=what==="continue"?"/api/automation/indeed/continue":`/api/local/${what==="launch"||what==="capture"?"browser":"automation"}/${what}/${p}`;
  setBusy(true);setError("");setMessage("");try{await jsonReq(base+endpoint,headers,{});setMessage(what==="capture"?"Encrypted locally; cloud import pending.":`${titles[p]} ${what} request succeeded.`);await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 return <div className="reference-page"><h1>Local manual automation</h1><p>Uses your original local Chrome CDP and FastAPI processes. No cloud actions are sent from this page.</p>
 <label>Local API key (if configured) <input type="password" autoComplete="off" value={key} onChange={e=>{setKey(e.target.value);setStatus(null);setCDP(null)}}/></label><button className="my-btn" onClick={()=>void refresh()} disabled={busy}>Connect / refresh</button>
 {error&&<ErrorBanner message={error}/>}<p role="status">{message}</p>
 <section className="reference-panel"><table className="my-table"><thead><tr><th>Portal</th><th>Local process</th><th>Browser</th><th>Controls</th></tr></thead><tbody>{PORTALS.map(p=>{const running=active(status?.runs?.[p]?.status||"");return <tr key={p}><td>{titles[p]}</td><td>{status?.runs?.[p]?.status||"—"}</td><td>{cdp?.[p]?.connected?"CDP connected":"Not connected"}</td><td><div style={{display:"flex",gap:5,flexWrap:"wrap"}}><button className="my-btn" disabled={busy||!status} onClick={()=>void action(p,"launch")}>Open browser</button><button className="my-btn dark" disabled={busy||!status||running||!cdp?.[p]?.connected} onClick={()=>void action(p,"start")}>Start</button><button className="my-btn" disabled={busy||!running} onClick={()=>void action(p,"stop")}>Stop</button><button className="my-btn" disabled={busy||!status||running||!cdp?.[p]?.connected} onClick={()=>void action(p,"capture")}>Capture session</button>{p==="indeed"&&status?.runs?.indeed?.human_verification&&<button className="my-btn" disabled={busy} onClick={()=>void action(p,"continue")}>Continue verification</button>}</div></td></tr>})}</tbody></table></section>
 <p>Login in the actual local browser. Captures are encrypted on this PC; a saved cookie is not proof that a cloud session works.</p><a href="https://autonomous-career-agent-cloud.pages.dev/#/recruiters">Open cloud workspace</a></div>;
}
