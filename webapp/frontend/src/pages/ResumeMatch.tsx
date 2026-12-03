import { useState } from "react";
import type { ChangeEvent, CSSProperties } from "react";
import { FileText, Search, MapPin, ExternalLink } from "lucide-react";
import { api, CLOUD_RUNNER_MODE } from "../api/client";
import { PageHeader, ErrorBanner } from "../components/ui";
import { rankJobs } from "../lib/resumeMatch.mjs";
import type { CatalogueJob, MatchReport } from "../lib/resumeMatch.mjs";

async function catalogue(): Promise<CatalogueJob[]> {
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
    if (batch.length < limit) break;
    if (offset >= 19800) throw new Error("Catalogue exceeds the 20,000-record browser limit; no partial ranking was returned.");
  }
  return rows;
}

export default function ResumeMatch() {
  const [resume, setResume] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<MatchReport | null>(null);
  const [shown, setShown] = useState(20);
  const [location, setLocation] = useState("");
  const selectFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setReading(true); setError(""); setReport(null); setResume(""); setFileName("");
    try { const { extractResume } = await import("../lib/resumeText"); setResume(await extractResume(file)); setFileName(file.name); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to read file."); }
    finally { setReading(false); }
  };
  const match = async () => {
    setBusy(true); setError(""); setReport(null); setShown(20);
    try { setReport(rankJobs(resume, await catalogue())); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to match résumé."); }
    finally { setBusy(false); }
  };
  const filtered = report?.results.filter(r => !location.trim() || (r.job.location || "").toLowerCase().includes(location.trim().toLowerCase())) ?? [];
  return <div className="reference-page">
    <PageHeader title="Upload Your Resume" subtitle="Discover the closest job matches from the existing CareerAgent job catalogue." />
    <section className="reference-panel" style={{ padding: 24, marginBottom: 22 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}><FileText size={22}/><h2 style={{ margin: 0 }}>Your résumé</h2></div>
      <p style={{ color: "#6f6a60", lineHeight: 1.6 }}>Choose a text-based PDF or TXT file (up to 10 MB), or paste your résumé. Your file and text stay in this browser; nothing is uploaded or saved.</p>
      <label style={{ display: "block", border: "1px dashed #c9c0ae", borderRadius: 12, padding: 18, margin: "16px 0" }}>
        <span style={{ display: "block", marginBottom: 8, fontWeight: 600 }}>{reading ? "Extracting résumé…" : "Select résumé file"}</span>
        <input type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={busy || reading} onChange={selectFile} aria-label="Select résumé file"/>
        {fileName && <span style={{ display: "block", marginTop: 8 }}>{fileName}</span>}
      </label>
      <label htmlFor="resume-match-text" style={{ display: "block", fontWeight: 600, marginBottom: 8 }}>Review or paste extracted text</label>
      <textarea id="resume-match-text" rows={7} maxLength={60000} value={resume} disabled={busy || reading} onChange={e => { setResume(e.target.value); setReport(null); }} placeholder="Paste your experience, skills, education and projects…" style={{ width: "100%", boxSizing: "border-box", border: "1px solid #d8d1c4", borderRadius: 10, padding: 12, background: "#fff", color: "#25231f", resize: "vertical" }}/>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
        <button className="my-btn dark" disabled={busy || reading || resume.trim().length < 80} onClick={match}><Search size={15} style={{ display: "inline", marginRight: 6 }}/>{busy ? "Comparing with catalogue…" : "Find matching jobs"}</button>
        <button className="my-btn soft" disabled={busy || reading} onClick={() => { setResume(""); setFileName(""); setReport(null); setError(""); setLocation(""); }}>Clear résumé</button>
      </div>
      {error && <div role="alert" style={{ marginTop: 16 }}><ErrorBanner message={error}/></div>}
    </section>
    {report && <section aria-live="polite">
      <div className="reference-panel" style={{ padding: 18, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 8px" }}>Your job matches</h2>
        <p>Compared {report.scanned.toLocaleString()} stored records · {report.usable.toLocaleString()} usable jobs · {report.excluded.toLocaleString()} incomplete or duplicate records excluded.</p>
        <p>Detected skills: {report.resumeSkills.join(", ") || "No dictionary skills detected; text matching used."}</p>
        <p style={{ fontSize: 13, color: "#6f6a60" }}>Relevance scores measure skill and text overlap, not eligibility or hiring probability. Listings are historical; check the original posting. JD skill mentions may be optional.</p>
        <label>Filter by location <input className="reference-search" value={location} onChange={e => { setLocation(e.target.value); setShown(20); }} placeholder="e.g. Hyderabad" style={{ marginLeft: 8 }}/></label>
        <p><strong>{filtered.length}</strong> relevant matches</p>
      </div>
      {!filtered.length && <div className="reference-panel" style={{ padding: 20 }}>No sufficiently relevant jobs found. Try a fuller résumé or clear the location filter.</div>}
      <div className="my-job-grid">
        {filtered.slice(0, shown).map(({ job, score, matchedSkills, missingSkills, matchedTerms }) => <article className="job-card" key={job.job_ref || job.url}>
          <div className="job-top">
            <div className="company-logo">{(job.company || "?").split(/\s+/).slice(0, 2).map(s => s[0]).join("").toUpperCase()}</div>
            <div className="company-info"><div className="company-name">{job.company && job.company !== "Unknown_Company" ? job.company : "Company not captured"}</div><span className="via">via {job.source || job.platform || "catalogue"}</span></div>
            <div className="score-wrap"><div className="score-ring" style={{ "--pct": `${score}%` } as CSSProperties}><div className="score-inner">{score}%</div></div><span className="score-label">Relevance</span></div>
          </div>
          <div className="job-body"><h3 className="job-title">{job.title}</h3>
            <div className="job-posted">Discovered: {job.discovered_at ? new Date(job.discovered_at).toLocaleDateString() : "Unknown date"}</div>
            <div className="tag-row">{job.location && <span className="tag"><MapPin size={12}/>{job.location}</span>}</div>
            <p className="why"><strong>Matched skills:</strong> {matchedSkills.join(", ") || "No dictionary skill overlap"}</p>
            <p className="why"><strong>Shared terms:</strong> {matchedTerms.join(", ") || "—"}</p>
            {!!missingSkills.length && <p className="why"><strong>JD skills not detected:</strong> {missingSkills.join(", ")}</p>}
            <details style={{ marginBottom: 12 }}><summary>Stored job description</summary><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{job.description}</p></details>
            <div className="card-actions"><a className="my-btn soft" href={job.url} target="_blank" rel="noopener noreferrer">View original job <ExternalLink size={13} style={{ display: "inline" }}/></a></div>
          </div>
        </article>)}
      </div>
      {shown < filtered.length && <button className="my-btn soft" style={{ marginTop: 16 }} onClick={() => setShown(n => n+20)}>Show more matches</button>}
    </section>}
  </div>;
}
