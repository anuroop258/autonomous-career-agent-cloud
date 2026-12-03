import { useState } from "react";
import type { ChangeEvent, CSSProperties } from "react";
import { FileText, Search } from "lucide-react";
import { PageHeader, ErrorBanner } from "../components/ui";
import { analyzeResume } from "../lib/resumeReview.mjs";
import type { ResumeReview } from "../lib/resumeReview.mjs";

const textStyle: CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #d8d1c4", borderRadius: 10, padding: 12, background: "#fff", color: "#25231f", resize: "vertical", font: "inherit" };
const panelStyle: CSSProperties = { padding: 20, minWidth: 0 };
const muted: CSSProperties = { color: "#6f6a60", fontSize: 13, lineHeight: 1.6 };

function Terms({ title, items, missing = false }: { title: string; items: string[]; missing?: boolean }) {
  return <div className="reference-panel" style={panelStyle}>
    <h3 style={{ marginTop: 0 }}>{title} ({items.length})</h3>
    {items.length ? <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>{items.map(item => <span key={item} className="tag" style={{ background: missing ? "#f7eee0" : "#e4f0e8", color: missing ? "#795022" : "#28563d", padding: "6px 10px" }}>{item}</span>)}</div> : <p style={muted}>None detected.</p>}
  </div>;
}

export default function ResumeTailoring() {
  const [resume, setResume] = useState("");
  const [jd, setJd] = useState("");
  const [fileName, setFileName] = useState("");
  const [reading, setReading] = useState(false);
  const [report, setReport] = useState<ResumeReview | null>(null);
  const [error, setError] = useState("");
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    setReading(true); setReport(null); setError(""); setResume(""); setFileName("");
    try { const { extractResume } = await import("../lib/resumeText"); setResume(await extractResume(file)); setFileName(file.name); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to read your résumé."); }
    finally { setReading(false); }
  };
  const analyze = () => {
    setReport(null); setError("");
    try { setReport(analyzeResume(resume, jd)); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to analyze your résumé."); }
  };
  return <div className="reference-page">
    <PageHeader title="Resume Tailoring" subtitle="Compare your own résumé with any job description and see what to improve before applying." />
    <p style={muted}>Private by design: your résumé and job description are processed on your device. No upload to a server, no AI account, and no automatic application or résumé rewrite.</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", gap: 16, marginBottom: 16 }}>
      <section className="reference-panel" style={panelStyle}>
        <h2 style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 0, fontSize: 19 }}><FileText size={20}/>1. Upload Your Resume</h2>
        <p style={muted}>Text-based PDF or TXT, up to 10 MB. You can also paste your résumé.</p>
        <label style={{ display: "block", padding: 14, border: "1px dashed #c9c0ae", borderRadius: 12, marginBottom: 12 }}>
          <span style={{ display: "block", marginBottom: 8, fontWeight: 600 }}>{reading ? "Extracting text…" : "Choose résumé file"}</span>
          <input type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={reading} onChange={upload}/>
          {fileName && <span style={{ display: "block", marginTop: 8 }}>{fileName}</span>}
        </label>
        <label htmlFor="review-resume" style={{ display: "block", marginBottom: 8 }}>Review or paste résumé text</label>
        <textarea id="review-resume" style={textStyle} rows={12} maxLength={60000} disabled={reading} value={resume} onChange={e => { setResume(e.target.value); setReport(null); setError(""); }} placeholder="Your experience, skills, projects and education…"/>
      </section>
      <section className="reference-panel" style={panelStyle}>
        <h2 style={{ marginTop: 0, fontSize: 19 }}>2. Job Description</h2>
        <p style={muted}>Paste the role, responsibilities and qualifications from any job posting.</p>
        <label htmlFor="review-jd" style={{ display: "block", marginBottom: 8 }}>Paste job description</label>
        <textarea id="review-jd" style={textStyle} rows={18} maxLength={60000} value={jd} onChange={e => { setJd(e.target.value); setReport(null); setError(""); }} placeholder="Job title, required skills, experience, responsibilities…"/>
      </section>
    </div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 20 }}>
      <button className="my-btn dark" disabled={reading || resume.trim().length < 80 || jd.trim().length < 60} onClick={analyze}><Search size={15} style={{ display: "inline", marginRight: 6 }}/>Analyze Resume Match</button>
      <button className="my-btn soft" disabled={reading} onClick={() => { setResume(""); setJd(""); setFileName(""); setReport(null); setError(""); }}>Clear both</button>
    </div>
    {error && <div role="alert"><ErrorBanner message={error}/></div>}
    {report && <section aria-live="polite">
      <div className="reference-panel" style={{ ...panelStyle, marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>Your match report</h2>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 24 }}>
          <div style={{ textAlign: "center" }}><div className="score-ring" style={{ "--pct": `${report.score}%`, width: 92, height: 92 } as CSSProperties}><div className="score-inner" style={{ fontSize: 22 }}>{report.score}%</div></div><strong>Overall match</strong></div>
          <div><p><strong>{report.skillCoverage === null ? "Not scored" : report.skillCoverage + "%"}</strong> · Skill mention coverage</p><p><strong>{report.keywordCoverage === null ? "Not scored" : report.keywordCoverage + "%"}</strong> · Other keyword coverage</p></div>
        </div>
        <p style={muted}>This is a transparent text-alignment estimate: 70% skill coverage and 30% other keyword coverage when both are available; otherwise the available component is used. It does not predict ATS acceptance or verify qualifications. Skill mentions may include optional requirements.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))", gap: 14, marginBottom: 16 }}>
        <Terms title="Matched skills" items={report.matchedSkills}/>
        <Terms title="JD skills not detected" items={report.missingSkills} missing/>
        <Terms title="Matched keywords" items={report.matchedKeywords}/>
        <Terms title="Other keywords to review" items={report.missingKeywords} missing/>
      </div>
      <div className="reference-panel" style={{ ...panelStyle, marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>Tailoring suggestions</h2>
        {report.suggestions.map(s => <div key={s.title} style={{ borderBottom: "1px solid #eee8dc", padding: "10px 0" }}><strong>{s.title}</strong><p style={{ margin: "6px 0", lineHeight: 1.65 }}>{s.detail}</p></div>)}
      </div>
      {!!report.evidence.length && <div className="reference-panel" style={{ ...panelStyle, marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>Relevant résumé evidence</h2>
        <p style={muted}>Existing excerpts to consider prioritizing. No new achievements have been generated.</p>
        {report.evidence.map((e,i) => <div key={i} style={{ borderBottom: "1px solid #eee8dc", padding: "10px 0" }}><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "0 0 6px" }}>{e.text}</p><span style={muted}>{[...e.skills,...e.keywords].join(", ")}</span></div>)}
      </div>}
      {!!report.requirementLines.length && <div className="reference-panel" style={panelStyle}>
        <h2 style={{ marginTop: 0 }}>Requirements to verify manually</h2>
        <p style={muted}>These are extracted JD excerpts, not a determination of eligibility.</p>
        {report.requirementLines.map((line,i) => <p key={i} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{line}</p>)}
      </div>}
    </section>}
  </div>;
}
