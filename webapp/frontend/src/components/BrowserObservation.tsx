import {useEffect,useState} from 'react';
type Entry={task_id:string;attempt:number;received_at:number;terminal:boolean};
type Snapshot=Entry&{capture_status:string;captured_at:number|null;fresh:boolean;provider:string;stage:string;outcome:string|null;error:string|null;ledger_state:string|null;ledger_outcome:string|null;tabs:{title:string;url:string}[];selected:number|null;jpeg:string|null};
type Result={history:Entry[];snapshot:Snapshot|null};
export default function BrowserObservation(){
 const [password,setPassword]=useState(''),[credential,setCredential]=useState(''),[choice,setChoice]=useState(''),[data,setData]=useState<Result|null>(null),[error,setError]=useState(''),[tick,setTick]=useState(0),[received,setReceived]=useState(0);
 useEffect(()=>{
  setData(null);setError('');if(!credential)return;
  let active=true;let controller:AbortController|null=null;
  async function load(){
   if(controller||document.hidden)return;
   controller=new AbortController();
   const timeout=window.setTimeout(()=>controller?.abort(),10000);
   try{
    const q=new URLSearchParams();if(choice){const [task,attempt]=choice.split(':');q.set('task_id',task);q.set('attempt',attempt);}
    const r=await fetch('/api/browser-observation?'+q,{headers:{'X-Automation-Password':credential},cache:'no-store',redirect:'error',signal:controller.signal});
    const body=await r.json();if(!r.ok)throw Error(body.detail||'Observation unavailable');
    if(active){setData(body);setReceived(Date.now());setError('');}
   }catch(e){if(active)setError(e instanceof Error?e.message:'Observation unavailable');}
   finally{clearTimeout(timeout);controller=null;}
  }
  void load();const id=window.setInterval(()=>void load(),5000);
  const visible=()=>{if(!document.hidden)void load()};document.addEventListener('visibilitychange',visible);
  return()=>{active=false;controller?.abort();clearInterval(id);document.removeEventListener('visibilitychange',visible);};
 },[credential,choice,tick]);
 const s=data?.snapshot;
 const live=!!s?.fresh&&s.capture_status==='captured'&&!error&&Date.now()-received<15000;
 return <section className="reference-panel" style={{marginBottom:16}}>
 <h2>Remote browser workspace</h2>
 <p>Owner-only observations from the actual bounded worker. Screenshots are read-only; use the existing private SSH handoff for manual interaction. No new browser is opened here.</p>
 {!credential?<form onSubmit={e=>{e.preventDefault();setCredential(password);setPassword('')}}><label>Automation password <input type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)} required/></label> <button className="my-btn dark">Unlock browser view</button></form>:<>
 <button className="my-btn" onClick={()=>{setCredential('');setChoice('');setData(null)}}>Lock</button> <button className="my-btn" onClick={()=>setTick(n=>n+1)}>Refresh</button>
 {error&&<p role="alert">{error}. Any previously displayed observation is historical, not live.</p>}
 <p><label>Run <select value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Latest observation</option>{data?.history.map(x=><option key={x.task_id+':'+x.attempt} value={x.task_id+':'+x.attempt}>{new Date(x.received_at*1000).toLocaleString()} — {x.task_id.slice(0,12)} / attempt {x.attempt}</option>)}</select></label></p>
 {!s?<p>{data?'No browser evidence recorded in the last 24 hours.':'Loading owner-only evidence…'}</p>:<>
 <p><strong>{live?'Recent live observation':s.terminal?'Final saved observation':'Last saved observation — not confirmed live'}</strong> · {s.provider} · {new Date(s.received_at*1000).toLocaleString()}</p>
 <p>Step: {s.stage} · Outcome: {s.outcome||s.ledger_outcome||'Pending'} {s.error?' · Error: '+s.error:''} · Queue: {s.ledger_state||'Unknown'}</p>
 <p>Browser evidence: {s.captured_at?new Date(s.captured_at*1000).toLocaleString():'Unavailable'} {s.capture_status==='previous'?' — earlier capture retained; not the current screen.':''}</p>
 <div style={{overflowX:'auto'}}><table className="my-table"><thead><tr><th>Tab</th><th>Observed URL (query omitted)</th></tr></thead><tbody>{s.tabs.map((t,i)=><tr key={i}><td>{i===s.selected?'Captured: ':''}{t.title||'Untitled'}</td><td style={{overflowWrap:'anywhere'}}>{t.url}</td></tr>)}</tbody></table></div>
 {s.jpeg?<img alt="Saved screenshot of the indicated remote browser tab" src={'data:image/jpeg;base64,'+s.jpeg} style={{width:'100%',height:'auto',border:'1px solid #888',marginTop:12}}/>:<p>No screenshot captured for this observation. The tab may have closed or capture may have timed out.</p>}
 </>}
 </>}
 <p>Snapshots expire from this view after 24 hours. They are not proof of submission or permission to retry.</p>
 </section>;
}
