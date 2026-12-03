# Visitor résumé matching
Route: `/#/resume-match` — Upload Your Resume in the Workspace sidebar.

Restores the original floral hero asset without reverting branding, backend, or runner fixes. PDF.js extracts selectable PDF text entirely in the browser. TXT and paste are supported. No uploaded document or extracted text leaves the browser. Scanned PDFs and DOCX are not supported in this version.

Cloudflare Pages uses a separate read-only catalogue endpoint over the existing D1 jobs table. No migration is required. The endpoint returns job metadata only, not owner-specific application details or scores. Local development uses the existing local jobs endpoint. The UI paginates the catalogue (up to an explicit 20,000 record limit), skips incomplete or blocked pages, deduplicates URLs, and ranks using IDF-weighted title/description overlap and dictionary skill coverage. Scores are heuristic relevance, not verified eligibility or hiring probability. Stored listing discovery dates are shown; active vacancy status is not verified.

Validate: `cd webapp/frontend && npm ci && npm run test:resume-match && npm run build`. Verify preview D1 binding, PDF extraction, ranked results, preferred artwork and existing routes before production promotion.
