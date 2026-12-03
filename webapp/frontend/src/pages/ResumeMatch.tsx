import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MapPin, ExternalLink } from "lucide-react";
import { api, CLOUD_RUNNER_MODE } from "../api/client";
import { rankJobs } from "../lib/resumeMatch.mjs";
import type { CatalogueJob, MatchReport } from "../lib/resumeMatch.mjs";
import { ResumeHeader, ResumeUpload, ResumeActions, ScoreDial, Metric, Chips, nextPaint, revealResults } from "../components/ResumeTools";

async function catalogue(onProgress:(count:number)=>void): Promise<CatalogueJob[]> {
  const rows: CatalogueJob[] = [];
  const limit = 200;
  for (let offset = 0; ; offset += limit) {
    let batch: CatalogueJob[];
    if (CLOUD_RUNNER_MODE) {
      const response = await fetch(`/api/resume-match/jobs?limit=${limit}&offset=${offset}`, { cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Job catalogue is unavailable. Please try again later.");
      batch = await response.json() as CatalogueJob[];
    } else { batch = await api.jobs({ limit, offset }); }
    if (!Array.isArray(batch)) throw new Error("Unexpected job catalogue response.");
    rows.push(...batch);
    onProgress(rows.length);
    if (batch.length < limit) break;
    if (offset >= 19800) throw new Error("Catalogue exceeds the 20,000-record browser limit; no partial ranking was returned.");
  }
  // Local mode uses the unfiltered dashboard API; enforce the same age limit here.
  const now = Date.now();
  const unavailable = new Set(["expired","job_expired","job_unavailable","closed","job_closed","removed","job_removed","not_accepting_applications","no_longer_available"]);
  return rows.filter(job => {
    const raw = job.discovered_at || "";
    const normalized = raw.replace(" ", "T");
    const date = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized : normalized + "Z");
    const status = String((job as CatalogueJob & {status?: string}).status || "").trim().toLowerCase();
    const suffix = /^https:\/\/www\.naukri\.com\/job-listings-.*-(\d{2})(\d{2})(\d{2})\d{6}$/i.exec(job.url || "");
    if (suffix) {
      const stamp = Date.parse(`20${suffix[3]}-${suffix[2]}-${suffix[1]}T00:00:00Z`);
      const today = new Date(now).toISOString().slice(0, 10);
      if (Number.isFinite(stamp) && stamp < Date.parse(today) - 7 * 86400000) return false;
    }
    return Number.isFinite(date) && date <= now && date >= now - 7 * 86400000 &&
      !unavailable.has(status) && !!job.url && (job.description || "").trim().length >= 100;
  });
}

export default function ResumeMatch() {
  const [resume,setResume]=useState("");
  const [fileName,setFileName]=useState("");
  const [busy,setBusy]=useState(false);
  const [reading,setReading]=useState(false);
  const [error,setError]=useState("");
  const [progress,setProgress]=useState("");
  const [report,setReport]=useState<MatchReport|null>(null);
  const [shown,setShown]=useState(20);
  const [location,setLocation]=useState("");
  const resultsRef=useRef<HTMLElement>(null);
  useEffect(()=>{if(report)revealResults(resultsRef.current);},[report]);

  const selectFile=async(file:File)=>{
    setReading(true);setProgress("Extracting text from your file...");setError("");setReport(null);setResume("");setFileName("");
    try{const {extractResume}=await import("../lib/resumeText");setResume(await extractResume(file));setFileName(file.name);}
    catch(e){setError(e instanceof Error?e.message:"Unable to read your resume.");}
    finally{setReading(false);}
  };
  const match=async()=>{
    setBusy(true);setError("");setReport(null);setShown(20);setLocation("");setProgress("Loading the job catalogue...");
    try{
      await nextPaint();
      const jobs=await catalogue(count=>setProgress(`Loaded ${count.toLocaleString()} job records...`));
      setProgress("Comparing your resume and ranking jobs...");await nextPaint();
      setReport(rankJobs(resume,jobs));
    }catch(e){setError(e instanceof Error?e.message:"Unable to match your resume.");}
    finally{setBusy(false);}
  };
  const filtered=report?.results.filter(r=>!location.trim()||(r.job.location||"").toLowerCase().includes(location.trim().toLowerCase()))??[];
  return <div className="rt-page">
    <ResumeHeader eyebrow="Career discovery" title="Upload Your Resume" description="Match your resume against jobs discovered in the last 7 days. Recent discovery does not guarantee the employer is still accepting applications."/>
    <div className="rt-input-grid rt-single"><ResumeUpload value={resume} fileName={fileName} reading={reading} disabled={busy||reading} onText={v=>{setResume(v);setReport(null);setError("");}} onFile={selectFile}/></div>
    <ResumeActions busy={busy} reading={reading} ready={resume.trim().length>=80} done={!!report} label="Find Matching Jobs" progress={progress} error={error} onRun={match} onClear={()=>{setResume("");setFileName("");setReport(null);setError("");setLocation("");}}/>
    {report&&<section className="rt-results" ref={resultsRef} tabIndex={-1} aria-label="Job match results">
      <div className="rt-result-hero">
        {report.results.length>0&&<ScoreDial score={report.results[0].score} label="Top match"/>}
        <div className="rt-result-copy"><span className="rt-result-kicker"><CheckCircle2 size={15}/>Analysis complete</span><h2>Your Job Matches</h2><p>{report.results.length ? "Ranked from the closest match to the lowest." : "No sufficiently relevant jobs found."}</p></div>
        <div className="rt-metrics"><Metric label="Records scanned" value={report.scanned.toLocaleString()}/><Metric label="Usable jobs" value={report.usable.toLocaleString()}/><Metric label="Relevant matches" value={report.results.length.toLocaleString()}/></div>
      </div>
      <p className="rt-fineprint">{report.excluded.toLocaleString()} incomplete or duplicate records excluded. Scores are relevance estimates, not eligibility or hiring probability. Listings are recently discovered, not independently verified open. Check the original listing for current availability.</p>
      <section className="rt-panel rt-terms-good"><div className="rt-section-title"><h3>Skills Detected in Your Resume</h3><span className="rt-count">{report.resumeSkills.length}</span></div><Chips items={report.resumeSkills} tone="good"/></section>
      <div className="rt-filter"><h2>{filtered.length} matching jobs</h2><input aria-label="Filter jobs by location" value={location} onChange={e=>{setLocation(e.target.value);setShown(20);}} placeholder="Filter by location..."/></div>
      {!filtered.length&&<div className="rt-empty">No relevant recent jobs found. Try a fuller resume, clear the location filter, or check back after the next job search.</div>}
      <div className="rt-job-grid">{filtered.slice(0,shown).map(({job,score,matchedSkills,missingSkills,matchedTerms})=><article className="rt-panel rt-job" key={job.job_ref||job.url}>
        <div className="rt-job-head"><div className="rt-job-title"><h3>{job.title}</h3><p>{job.company&&job.company!=="Unknown_Company"?job.company:"Company not captured"}</p></div><ScoreDial score={score} label="Relevance"/></div>
        <div className="rt-job-body">
          <div className="rt-job-meta">{job.location&&<span><MapPin size={13}/>{job.location}</span>}<span>{job.source||job.platform||"Catalogue"}</span><span>{job.discovered_at?new Date(job.discovered_at).toLocaleDateString():"Unknown date"}</span></div>
          <div><h4>Matched Skills</h4><Chips items={matchedSkills} tone="good"/></div>
          {!!missingSkills.length&&<div><h4>JD Skills Not Detected</h4><Chips items={missingSkills} tone="warn"/></div>}
          <details className="rt-details"><summary>Job description and shared terms</summary><Chips items={matchedTerms}/><p>{job.description}</p></details>
          <div className="rt-job-footer"><a className="rt-primary" href={job.url} target="_blank" rel="noopener noreferrer">View Original Job <ExternalLink size={14}/></a></div>
        </div></article>)}</div>
      {shown<filtered.length&&<button className="rt-secondary" style={{marginTop:16}} onClick={()=>setShown(n=>n+20)}>Show More Matches</button>}
    </section>}
  </div>;
}
