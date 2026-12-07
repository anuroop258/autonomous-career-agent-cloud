# Native Naukri / Indeed headless lifecycle
Based on c036b09 (visible dispatch fix). The existing GitHub native workflow already starts isolated headless Chromium; no second browser engine or provider is needed.
Cloud-only flag CAREER_AGENT_HEADLESS_CLEANUP=1 is wired only to the isolated native runner. No change to local or visible Chrome tab preservation.
- Existing native confirmation and database outcome must agree before closing the job's pages.
- Safe pre-application skips may close. Unknown, human verification, unfinished dry-run, external or failed application stops the run and saves bounded encrypted evidence when possible. Headless mode does not promise an interactive CAPTCHA handoff; use the separately authenticated visible/manual path after reconciliation.
- Preserve the search controller and all preexisting tabs. No stacking of completed owned application tabs.
- The original Naukri engine hardcodes dry_run=True; this patch does NOT enable submission. Indeed's existing native behavior is unchanged. Do not bypass owner consent or existing live readiness gates.
- Native/event lanes remain mutually exclusive in production. Do not enable the native lane while the event gateway is enabled; shared cross-lane fencing/history and terminal persistence are still outstanding. Verify portal-specific login, actual confirmation, cap across native/external routes, and encrypted state persistence before enabling native automation.
- For integration, retain visible-browser work and cloud PR #16's submission intent contract. This is a lifecycle patch, not an automatic submission implementation. Actual portal requests and deployment have not been performed.
