import { useId, useState } from "react";
import type { ChangeEvent, DragEvent, ReactNode, CSSProperties } from "react";
import { FileText, Upload, CheckCircle2, LoaderCircle, ShieldCheck, ArrowRight, AlertCircle } from "lucide-react";
import "./resume-tools.css";

export function ResumeHeader({ title, description, eyebrow }: { title: string; description: string; eyebrow: string }) {
  return <header className="rt-hero"><div className="rt-hero-copy"><span className="rt-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div><div className="rt-private"><ShieldCheck size={19}/><div><strong>Private by design</strong><span>Files stay on your device</span></div></div></header>;
}
export function ResumeUpload({ value, fileName, reading, disabled, onText, onFile }: { value: string; fileName: string; reading: boolean; disabled: boolean; onText: (v: string) => void; onFile: (f: File) => void }) {
  const id = useId();
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState(false);
  const choose = (e: ChangeEvent<HTMLInputElement>) => { const f=e.target.files?.[0]; e.target.value=""; if(f&&!disabled) { setEditing(false); onFile(f); } };
  const drop = (e: DragEvent<HTMLLabelElement>) => { e.preventDefault(); setDragging(false); const f=e.dataTransfer.files[0]; if(f&&!disabled){setEditing(false);onFile(f);} };
  return <section className="rt-panel rt-upload-panel">
    <div className="rt-panel-title"><span className="rt-icon"><FileText size={21}/></span><div><h2>Upload Your Resume</h2><p>PDF or TXT, up to 10 MB</p></div></div>
    <label htmlFor={id} className={`rt-drop ${dragging ? "rt-drop-active" : ""} ${fileName && value ? "rt-drop-ready" : ""} ${disabled ? "rt-drop-disabled" : ""}`} onDragOver={e=>{e.preventDefault();if(!disabled)setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={drop}>
      <input id={id} className="rt-file" type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={disabled} onChange={choose}/>
      <span className="rt-drop-icon">{reading ? <LoaderCircle className="rt-spin" size={27}/> : fileName&&value ? <CheckCircle2 size={27}/> : <Upload size={27}/>}</span>
      <strong>{reading ? "Extracting resume text..." : fileName&&value ? fileName : "Drop your resume here"}</strong>
      <span>{reading ? "Reading your document" : fileName&&value ? "File ready for analysis" : "Or click to choose a file"}</span>
      {!reading && <span className="rt-file-button">{fileName ? "Change file" : "Choose file"}</span>}
    </label>
    <div className="rt-edit-row"><button type="button" className="rt-text-button" disabled={disabled} aria-expanded={editing || !fileName} onClick={()=>setEditing(v=>!v)}>{fileName ? (editing ? "Hide extracted text" : "Review extracted text") : (editing ? "Hide resume text" : "Paste resume text")}</button>{value.trim().length>0 && <span className="rt-ready"><CheckCircle2 size={14}/>{value.trim().split(/\s+/).length.toLocaleString()} words</span>}</div>
    {(editing || !fileName) && <textarea aria-label="Resume text" className="rt-textarea" rows={5} maxLength={60000} value={value} disabled={disabled} onChange={e=>onText(e.target.value)} placeholder="Paste your skills, work experience, education and projects..." />}
  </section>;
}

export function ResumeActions({ busy, reading, ready, done, label, progress, error, onRun, onClear }: {busy:boolean;reading:boolean;ready:boolean;done:boolean;label:string;progress:string;error:string;onRun:()=>void;onClear:()=>void}) {
  return <div className="rt-actions" aria-busy={busy||reading}>
    <div className="rt-action-buttons"><button className="rt-primary" type="button" disabled={busy||reading||!ready} onClick={onRun}>{busy ? <LoaderCircle className="rt-spin" size={19}/> : <ArrowRight size={19}/>} {busy ? "Analyzing..." : label}</button><button className="rt-secondary" type="button" disabled={busy||reading} onClick={onClear}>Clear</button></div>
    <div className={`rt-status ${done ? "rt-status-done" : ""}`} role="status" aria-live="polite">{busy||reading ? <LoaderCircle size={17} className="rt-spin"/> : done ? <CheckCircle2 size={18}/> : <ShieldCheck size={17}/>}<span>{busy||reading ? progress : done ? "Analysis complete. Results are ready." : ready ? "Ready to analyze" : "Add the required information to continue."}</span></div>
    {(busy||reading) && <div className="rt-progress" aria-hidden="true"><span/></div>}
    {error && <div className="rt-error" role="alert"><AlertCircle size={18}/>{error}</div>}
  </div>;
}
export function ScoreDial({ score, label = "Match score" }: { score: number; label?: string }) {
  const val=Math.max(0,Math.min(100,score));
  return <div className="rt-score-dial" style={{"--rt-score": `${val}%`, "--rt-ring":val>=75?"#78dbab":val>=45?"#f4c86f":"#f2a196"} as CSSProperties} aria-label={`${label}: ${val}%`}><div><strong>{val}%</strong><span>{label}</span></div></div>;
}
export function Metric({ value, label, children }: {value: ReactNode; label: string; children?: ReactNode}) { return <div className="rt-metric"><span>{label}</span><strong>{value}</strong>{children}</div>; }
export function Chips({ items, tone = "neutral" }: { items: string[]; tone?: "good"|"warn"|"neutral" }) {
  return items.length ? <div className="rt-chips">{items.map(item=><span key={item} className={`rt-chip rt-chip-${tone}`}>{tone==="good" && <CheckCircle2 size={13}/>} {item}</span>)}</div> : <p className="rt-muted">None detected.</p>;
}
export function TermsPanel({title,items,tone}: {title:string;items:string[];tone:"good"|"warn"|"neutral"}) {
  return <section className={`rt-panel rt-terms rt-terms-${tone}`}><div className="rt-section-title"><h3>{title}</h3><span className="rt-count">{items.length}</span></div><Chips items={items} tone={tone}/></section>;
}
export function nextPaint(): Promise<void> { return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))); }
export function revealResults(el: HTMLElement | null) { if(!el)return; el.focus({preventScroll:true}); el.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"}); }
