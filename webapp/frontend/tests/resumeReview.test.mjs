import test from "node:test";
import assert from "node:assert/strict";
import { analyzeResume } from "../src/lib/resumeReview.mjs";
const resume = "Python, SQL, MySQL, machine learning, LangChain, RAG and FastAPI.\nBuilt a RAG pipeline with Python and LangChain and measured retrieval precision at 91%.\nDeveloped APIs and maintained model evaluation documentation.";
const jd = "Generative AI engineer. Build retrieval augmented generation pipelines with Python and LangChain. Experience with PostgreSQL and Kubernetes. 3+ years of experience required. Evaluate retrieval precision and document results.";
test("matches skills, distinguishes database products, retains evidence and flags requirements", () => {
  const r=analyzeResume(resume,jd);
  assert.ok(r.matchedSkills.includes("Python"));
  assert.ok(r.missingSkills.includes("PostgreSQL"));
  assert.ok(!r.matchedSkills.includes("PostgreSQL"));
  assert.ok(r.evidence.some(x=>x.text.includes("91%")));
  assert.ok(r.requirementLines.length);
  assert.ok(r.score>=0 && r.score<=100);
});
test("related resume scores above unrelated resume", () => {
  const unrelated="Experienced accountant skilled in bookkeeping and GST tax preparation. Managed financial statements invoices and reconciliations.";
  assert.ok(analyzeResume(resume,jd).score>analyzeResume(unrelated,jd).score);
});
test("rejects empty or insufficient input", () => {
  assert.throws(()=>analyzeResume("hi",jd));
  assert.throws(()=>analyzeResume(resume,"hi"));
});
