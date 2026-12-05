# Continuous queue-only dispatch (draft)
Companion to private discovery PR #9. Existing queue is authority; new outbox
reserves one workflow, not a second application database. Wake via private
discovery service after feed cycle. Optional Cloudflare cron can invoke same
authenticated route, not a new dispatcher. Default disabled; do not change
existing environment flags before offline/production shadow validation.
Apply migration 021 after backup. EVENT_CONTINUOUS_WAKE_ENABLED=1 allows
queue-only **fill-only** execution with owner Start enabled; default rolling
24h cap 1 (maximum 5). No automatic final submission. Existing provider and
GitHub workflow quota must be checked before enabling. No wake without queued
continuous event. Manual fallback disabled. Workflow cannot claim manual work.
Ambiguous dispatch or persistence failure remains blocked, no automatic retry.
Operator must reconcile GitHub run, D1 claim and encrypted state before any
reset. Reconciliation UI is outstanding. Actual browser sessions, real D1 race,
GitHub dispatch, current Railway quota and OAuth not tested in this branch.
PR #16/#8 final-submission work remains separate and disabled. No deployment.
