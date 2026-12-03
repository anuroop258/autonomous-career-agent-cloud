import test from "node:test";
import assert from "node:assert/strict";
import { rankJobs } from "../src/lib/resumeMatch.mjs";
const resume = "Python SQL machine learning generative AI RAG LangChain vector databases FastAPI model evaluation statistical analysis trained classification data pipelines";
const jobs = [
  {
    "id": 1,
    "title": "Generative AI Engineer",
    "description": "Build retrieval augmented generation applications with Python, SQL, LangChain and FastAPI, using large language models.",
    "url": "https://example.com/1"
  },
  {
    "id": 2,
    "title": "Accountant",
    "description": "Handle GST tax filing, bookkeeping, accounting and financial analysis, maintain invoices and ledger transactions.",
    "url": "https://example.com/2"
  },
  {
    "id": 3,
    "title": "Just a moment...",
    "description": "Access denied you don't have permission to access the requested page. Verify that you are human.",
    "url": "https://example.com/3"
  },
  {
    "id": 4,
    "title": "Generative AI Engineer",
    "description": "Build retrieval augmented generation applications with Python, SQL, LangChain and FastAPI, using large language models.",
    "url": "https://example.com/1?utm_source=test"
  }
];
test("ranks relevant jobs and filters invalid or duplicate listings", () => {
  const r = rankJobs(resume, jobs);
  assert.equal(r.scanned,4); assert.equal(r.usable,2); assert.equal(r.excluded,2);
  assert.equal(r.results[0].job.id,1); assert.ok(r.results[0].matchedSkills.includes("Python"));
  assert.ok(r.results[0].missingSkills.includes("LLMs")); assert.ok(!r.results.some(x=>x.job.id===2));
});
test("insufficient text and empty catalogue", () => {
  assert.throws(()=>rankJobs("hi",jobs),/Not enough/); assert.equal(rankJobs(resume,[]).results.length,0);
});
test("unsafe URLs and owner scores are not reused", () => {
  const r=rankJobs(resume,[{...jobs[0],match_score:0},{...jobs[1],match_score:100},{...jobs[0],id:5,url:"javascript:alert(1)"}]);
  assert.equal(r.results[0].job.id,1);assert.equal(r.excluded,1);
});
