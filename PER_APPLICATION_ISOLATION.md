# Per-application outcome isolation

An uncertain employer result fences that vacancy, not every future application.
The existing shared browser lane remains exclusive while a worker is active.

After the matching GitHub execution is verified completed, its lease is expired,
and the bounded execution grace interval has passed, the controller atomically:

1. Sets stop_requested on that original application without changing its outcome.
2. Preserves all intents, identities, armed timestamps, receipts and attempt history.
3. Converts any expired RESERVED intent for that task to UNCERTAIN.
4. Finishes only that original dispatch with application_isolated_no_retry.

Queue claims, provider preflight and new one-use permits exclude isolated outcomes
from global blocking. The old vacancy remains blocked by strict hosted identity,
URL-alias checks, its original stopped task, and the submission-intent unique
posting identity. No uncertain task is reset or submitted again. Active claims,
unverifiable worker termination, unexpired leases and CAS conflicts keep the lane.
Continuous claims now record their task on the invoking dispatch for later checks.

The 024 migration widens the policy maximum to the owner's requested 100 while
preserving the existing enabled flag and current limit; it does not enable any
service or application submission. A separate owner configuration sets the limit.
Provider credit restrictions and bounded runtime limits are unchanged.

Validation: 155 existing and new Node tests passed. The isolation fixtures prove
that a different vacancy can reserve, claim, obtain a permit and arm exactly once
while the prior intent stays uncertain; Lever aliases and Greenhouse host aliases
remain fenced. Policy migration preserves ledger rows and confirmation triggers.
These fixtures are not employer submission evidence.
