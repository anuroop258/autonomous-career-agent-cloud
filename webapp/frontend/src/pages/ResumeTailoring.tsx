import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileText } from "lucide-react";
import { analyzeResume } from "../lib/resumeReview.mjs";
import type { ResumeReview } from "../lib/resumeReview.mjs";
import { ResumeHeader, ResumeUpload, ResumeActions, ScoreDial, Metric, Chips, TermsPanel, nextPaint, revealResults } from "../components/ResumeTools";

function Coverage({ value, label }: {value:number|null;label:string}) {
  return <Metric label={label} value={value===null?"N/A":value+"%"}>{value!==null&&<div className="rt-meter" aria-hidden="true"><span style={{width:value+"%"}}/></div>}</Metric>;
}

export default function ResumeTailoring() {
  const [resume,setResume]=useState("");
  const [jd,setJd]=useState("");
  const [fileName,setFileName]=useState("");
  const [reading,setReading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState("");
  const [report,setReport]=useState<ResumeReview|null>(null);
  const [error,setError]=useState("");
  const resultsRef=useRef<HTMLElement>(null);
  useEffect(()=>{if(report)revealResults(resultsRef.current);},[report]);
  const upload=async(file:File)=>{
    setReading(true);setProgress("Extracting text from your file...");setReport(null);setError("");setResume("");setFileName("");
    try{const {extractResume}=await import("../lib/resumeText");setResume(await extractResume(file));setFileName(file.name);}
    catch(e){setError(e instanceof Error?e.message:"Unable to read your resume.");}
    finally{setReading(false);}
  };
  const analyze=async()=>{
    setBusy(true);setReport(null);setError("");setProgress("Comparing your resume with the job description...");
    try{await nextPaint();setReport(analyzeResume(resume,jd));}
    catch(e){setError(e instanceof Error?e.message:"Unable to analyze your resume.");}
    finally{setBusy(false);}
  };
  return <div className="rt-page">
    <ResumeHeader eyebrow="Application toolkit" title="Resume Tailoring" description="Compare your resume with any job description. Find matching skills, identify gaps and see what to improve."/>
    <div className="rt-input-grid">
      <ResumeUpload value={resume} fileName={fileName} reading={reading} disabled={busy||reading} onText={v=>{setResume(v);setReport(null);setError("");}} onFile={upload}/>
      <section className="rt-panel rt-jd-panel"><div className="rt-panel-title"><span className="rt-icon"><FileText size={21}/></span><div><h2>Job Description</h2><p>Paste the full role and requirements</p></div></div>
        <textarea aria-label="Job description" className="rt-textarea" rows={11} maxLength={60000} disabled={busy||reading} value={jd} onChange={e=>{setJd(e.target.value);setReport(null);setError("");}} placeholder="Job title, responsibilities, required skills, experience and qualifications..."/>
        <div className="rt-edit-row"><span className="rt-muted">Include the complete requirements for a useful comparison.</span>{jd.trim()&&<span className="rt-ready">{jd.trim().split(/\s+/).length.toLocaleString()} words</span>}</div>
      </section>
    </div>
    <ResumeActions busy={busy} reading={reading} ready={resume.trim().length>=80&&jd.trim().length>=60} done={!!report} label="Analyze Match" progress={progress} error={error} onRun={analyze} onClear={()=>{setResume("");setJd("");setFileName("");setReport(null);setError("");}}/>
    {report&&<section className="rt-results" ref={resultsRef} tabIndex={-1} aria-label="Resume match report">
      <div className="rt-result-hero">
        <ScoreDial score={report.score}/>
        <div className="rt-result-copy"><span className="rt-result-kicker"><CheckCircle2 size={15}/>Analysis complete</span><h2>Match Report</h2><p>{report.score>=75?"Strong text alignment":report.score>=45?"Moderate text alignment":"Limited text alignment"} with this job description.</p></div>
        <div className="rt-metrics"><Coverage value={report.skillCoverage} label="Skill Coverage"/><Coverage value={report.keywordCoverage} label="Keyword Coverage"/><Metric label="Matched Skills" value={report.matchedSkills.length}/><Metric label="Skills to Review" value={report.missingSkills.length}/></div>
      </div>
      <p className="rt-fineprint">Score: 70% skill coverage and 30% keyword coverage when both are available. This is a text-alignment estimate, not an ATS acceptance probability or proof of eligibility. Job description mentions may be optional.</p>
      <div className="rt-pair-grid"><TermsPanel title="Matched Skills" items={report.matchedSkills} tone="good"/><TermsPanel title="Skills Not Detected" items={report.missingSkills} tone="warn"/><TermsPanel title="Matched Keywords" items={report.matchedKeywords} tone="good"/><TermsPanel title="Keywords to Review" items={report.missingKeywords} tone="warn"/></div>
      <div className="rt-stack">
        <section className="rt-panel"><div className="rt-section-title"><h3>Suggestions</h3><span className="rt-count">{report.suggestions.length}</span></div><div className="rt-suggestions">{report.suggestions.map((s,i)=><article className="rt-suggestion" key={s.title}><h4><span className="rt-number">{i+1}</span>{s.title}</h4><p>{s.detail}</p></article>)}</div></section>
        {!!report.evidence.length&&<section className="rt-panel"><details className="rt-details"><summary>Relevant Resume Evidence ({report.evidence.length})</summary><p className="rt-muted">Existing resume excerpts to prioritize. No new achievements have been generated.</p><div className="rt-evidence">{report.evidence.map((e,i)=><article key={i} className="rt-evidence-item"><p>{e.text}</p><Chips items={[...new Set([...e.skills,...e.keywords])]} tone="good"/></article>)}</div></details></section>}
        {!!report.requirementLines.length&&<section className="rt-panel rt-terms-warn"><details className="rt-details"><summary>Requirements to Verify ({report.requirementLines.length})</summary><p className="rt-muted">Check these original job description excerpts separately. A match score does not verify eligibility.</p><div className="rt-evidence">{report.requirementLines.map((line,i)=><article className="rt-evidence-item" key={i}><p>{line}</p></article>)}</div></details></section>}
      </div>
    </section>}
  </div>;
}
