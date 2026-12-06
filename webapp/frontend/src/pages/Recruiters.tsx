import { useState } from "react";
import OperationalControls,{LocalAutomation,isLocalWorkspace} from "./OperationalControls";
import { PageHeader, ErrorBanner, StatusBadge, EmptyState } from "../components/ui";

type Provider = "github" | "apify" | "railway";
type Run = { provider: Provider; request_id: string; day_utc: string; status: string; http_status: number | null; created_at: string; updated_at: string; workflow_status?: string; workflow_conclusion?: string | null; workflow_run_id?: string | null };
type Task = { task_id: string; portal: string; status: string; requested_at: string; updated_at: string; operation: string };
type State = { mode: string; applications_enabled: boolean; validation_enabled: boolean; validation_available?: boolean; utc_day: string; providers: Record<Provider,boolean>; runs: Run[]; tasks: Task[]; queue_available: boolean; credits_measured: boolean; automatic_scheduling_enabled: boolean; native_portals: Partial<Record<"naukri"|"indeed"|"linkedin"|"shine"|"timesjobs"|"glassdoor",boolean>>; portal_sessions?:Record<string,{saved_at:number}>|null; portal_browser_configured?:boolean; portal_browser_mode_blocked?:boolean; native_mode_blocked?:boolean };
const names: Record<Provider,string> = {github:"GitHub Actions",railway:"Railway",apify:"Apify"};
const providers: Provider[] = ["github","railway","apify"];
const endpoint="/api/owner/automation";
const formatDate=(s:string)=>{const d=new Date(s);return Number.isNaN(d.getTime())?"—":d.toLocaleString();};
async function ownerRequest<T>(password:string,body?:unknown):Promise<T> {
  const res=await fetch(endpoint,{method:body===undefined?"GET":"POST",headers:{"X-Automation-Password":password,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",credentials:"same-origin"});
  let data; try {data=await res.json();} catch {throw new Error("Owner API unavailable on this deployment.");}
  if(!res.ok) throw new Error(data.detail||`HTTP ${res.status}: ${data.status||"Request failed"}`);
  return data as T;
}
export default function Recruiters() {return isLocalWorkspace?<LocalAutomation/>:<CloudAutomation/>;}
function CloudAutomation() {
  // No password or operational data is persisted in localStorage/sessionStorage.
  const [password,setPassword]=useState("");
  const [state,setState]=useState<State|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  async function refresh() {
    setBusy(true);setError("");
    try {setState(await ownerRequest<State>(password));}
    catch(e){setState(null);setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function validate(provider:Provider) {
    if(!state || !window.confirm(`Run one synthetic ${names[provider]} validation? This may use provider credits. No job application will be submitted.`))return;
    setBusy(true);setError("");setNotice("");
    try {
      const r=await ownerRequest<{status:string}>(password,{provider,confirm_validation:true});
      setNotice(`${names[provider]}: ${r.status==="accepted"?"Dispatch accepted; refresh to check completion":r.status}.`);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{
      try{setState(await ownerRequest<State>(password));}catch{setState(null);}
      setBusy(false);
    }
  }
  async function stop(task:Task){
    if(!window.confirm("Request cancellation of this existing cloud task?"))return;
    setBusy(true);setError("");setNotice("");
    try{
      const r=await fetch("/api/automation/stop",{method:"POST",headers:{"X-Automation-Password":password,"Content-Type":"application/json"},body:JSON.stringify({task_id:task.task_id})});
      if(!r.ok)throw new Error(`Stop request failed (HTTP ${r.status}).`);
      setNotice("Stop requested. Refresh to check the final task status.");
      setState(await ownerRequest<State>(password));
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  function lock(){setPassword("");setState(null);setNotice("");setError("");}
  return <div className="reference-page">
    <PageHeader title="Automation" subtitle={state?"Cloud execution and job application control center":"Owner access required."}
      actions={state?<><button className="my-btn" disabled={busy} onClick={refresh}>Refresh</button><button className="my-btn dark" disabled={busy} onClick={lock}>Lock</button></>:undefined}/>
    {error&&<ErrorBanner message={error}/>}
    {!state?<section className="reference-panel" style={{maxWidth:480,margin:"32px auto"}}>
      <h2>Owner sign-in</h2><p>Enter your existing automation password. The public dashboard is unchanged.</p>
      <form onSubmit={e=>{e.preventDefault();void refresh();}}>
        <label htmlFor="owner-password">Automation password</label>
        <input id="owner-password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required style={{display:"block",width:"100%",margin:"8px 0 16px",padding:10,border:"1px solid #d6d3d1",borderRadius:8}}/>
        <button className="my-btn dark" disabled={busy||!password}>{busy?"Checking…":"Unlock automation"}</button>
      </form>
    </section>:<>
      {notice&&<p role="status">{notice}</p>}
      <OperationalControls password={password} tasks={state.tasks} native={state.native_portals||{}} portalSessions={state.portal_sessions} browserConfigured={state.portal_browser_configured} browserModeBlocked={state.portal_browser_mode_blocked} nativeModeBlocked={state.native_mode_blocked} refresh={refresh}/>

      <section className="reference-panel" style={{marginBottom:16}}>
        <h2>Native execution history</h2><p>Existing cloud task records and cancellation.</p>
        {!state.queue_available?<ErrorBanner message="Task queue unavailable."/>:state.tasks.length===0?<EmptyState label="No cloud tasks recorded."/>:<div className="my-application-card" style={{overflowX:"auto"}}><table className="my-table"><thead><tr><th>Portal</th><th>Operation</th><th>Status</th><th>Updated</th><th>Action</th></tr></thead><tbody>{state.tasks.map(t=><tr key={t.task_id}><td>{t.portal}</td><td>{t.operation}</td><td><StatusBadge status={t.status}/></td><td>{formatDate(t.updated_at)}</td><td>{["queued","running","stopping"].includes(t.status)?<button className="my-btn" disabled={busy||t.status==="stopping"} onClick={()=>void stop(t)}>Stop</button>:"—"}</td></tr>)}</tbody></table></div>}
      </section>
      <details className="reference-panel" style={{marginBottom:16}}><summary><strong>Operational limitations and provider accounts</strong></summary><p>Portal login and live non-submitting workflow, encrypted state synchronization, Gmail authorization, automatic scheduling and measured credit limits must pass before enabling unattended applications.</p>
        <p>Provider usage: <a href="https://github.com/anuroop258/autonomous-career-agent-cloud/actions" target="_blank" rel="noreferrer">GitHub</a> · <a href="https://railway.com/" target="_blank" rel="noreferrer">Railway</a> · <a href="https://console.apify.com/" target="_blank" rel="noreferrer">Apify</a>. No estimated remaining balance is presented as real usage.</p>
      </details>
      <details className="reference-panel" style={{marginBottom:16}}><summary><strong>Advanced diagnostics — provider validation</strong></summary>
      {state.validation_available===false&&<ErrorBanner message="Provider diagnostics are temporarily unavailable; operational controls are separate."/>}
      <p>Provider validation: {state.validation_enabled?"Enabled":"Disabled"} · UTC quota day: {state.utc_day} · Actual application costs not measured.</p>
      <div className="panel-grid" style={{marginBottom:16,marginTop:16}}>
        {providers.map(provider=>{
          const last=state.runs.find(r=>r.provider===provider);
          const today=state.runs.some(r=>r.provider===provider&&r.day_utc===state.utc_day);
          const verdict=last?.workflow_status==="completed"?(last.workflow_conclusion==="success"?"passed":last.workflow_conclusion||"unknown"):last?.status||"Not tested through controller";
          return <section key={provider} className="reference-panel">
            <h2>{names[provider]}</h2><p><StatusBadge status={state.providers[provider]?"Configured":"Not configured"}/></p>
            <p>Latest controller test: <strong>{verdict}</strong></p>
            {last&&<p>Updated {formatDate(last.updated_at)}{last.http_status!=null?` · HTTP ${last.http_status}`:""}</p>}
            {last?.workflow_run_id&&<p><a href={`https://github.com/anuroop258/autonomous-career-agent-cloud/actions/runs/${last.workflow_run_id}`} target="_blank" rel="noreferrer">Open execution evidence</a></p>}
            <p>Today's validation slot: {today?"Used":"Available"}.</p>
            <button className="my-btn dark" disabled={busy||today||state.validation_available===false||!state.validation_enabled||!state.providers[provider]} onClick={()=>void validate(provider)}>Run validation</button>
          </section>;
        })}
      </div>
      </details>
    </>}
  </div>;
}
