# Staged provider validation bridge

This is a **manual validation-only** bridge. It does not enable applications, decrypt private records, create real jobs, synchronize the dashboard or change existing scheduling. Existing production dispatch and database tables are unchanged. The GitHub smoke test is already available on main. Railway and Apify are currently synthetic-only services.

## Authorized setup (not performed by this patch)

1. Review and merge this branch after CI, then verify the Cloudflare Pages deployment. Back up production D1 and apply only migrations/0003_provider_validation.sql (additive table). Do not reset existing data.
2. Configure the existing Cloudflare internal API key as before. The new /api/worker/provider-validation route inherits internal-key protection from functions/_middleware.js. Do not expose it publicly or pass secrets in URLs.
3. Configure APIFY_VALIDATION_ACTOR_ID with the exact previously tested private Actor, and APIFY_VALIDATION_TOKEN with the least privileges available for that Actor. Build 0.0.2 is pinned. Check available credits.
4. With the owner's approval, create the Railway generated HTTPS domain, set a dedicated randomly generated RUNNER_API_KEY (at least 32 characters) on Railway, and put the same key in Cloudflare RAILWAY_RUNNER_API_KEY. Set RAILWAY_RUNNER_URL to the exact generated HTTPS origin. Check serverless sleep and remaining trial/free credit.
5. GitHub uses the existing dispatch token and exact public source repository; no additional GitHub secret is needed.
6. Only after checking free limits, set PROVIDER_VALIDATION_ENABLED=1. POST JSON {"provider":"github","confirm_validation":true} to /api/worker/provider-validation using the internal X-API-Key header. Substitute apify or railway individually. Use GET on the same route for the safe ledger. GitHub returns accepted, not success; check the matching request ID in Actions. Disable the flag after testing.

The D1 ledger atomically reserves one validation slot per provider per UTC day. An error or timeout is not retried, because the upstream run may have started. Apify uses an explicit 180s timeout, 1GB, maxTotalChargeUsd=0.10, no automatic restart and limited permissions; this is a requested provider limit, not proof of billing behavior. Railway and GitHub have no proven monetary cap in this bridge. Do not enable automatically or add schedules. The daily slot is only a validation guard, not a production cross-provider application lease or monthly budget.

Never merge/enable if preview tests fail. No real provider was invoked by the mock tests. Remaining: live Cloudflare-to-provider testing, private bundle decryption/round-trip, state write permissions, fenced application queue, real portal dry runs, Gmail and measured full application costs.

References:
- https://docs.apify.com/api/v2/actor-run-sync-post
- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://docs.railway.com/deployments/serverless
