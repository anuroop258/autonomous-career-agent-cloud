# Standalone Submit Only

As the existing repository owner `anuroop258`, open Actions → **CareerAgent Submit Only** → Run workflow on **main**.

Use the existing task UUID and its exact original ATS application URL. Start with `operation=verify_only`; this makes authenticated reads only. For the final request select `operation=submit`, `confirm_submit=YES`, and confirm that you verified no prior submission. Never use a quarantined or submission-uncertain task. Do not rerun failed submit jobs; inspect the original task/dispatch first. A fresh dispatch is required after any explicit owner reconciliation.

## Existing prerequisites

- Repository Actions secret `AUTOMATION_PASSWORD`: the **existing Cloudflare Automation owner password**, not the employer/Google password and not the worker/API key. Reuse its existing value securely; do not regenerate credentials. This is required even for the read-only check. No password is accepted as a workflow input or written to source/logs.
- Production must include `c0773ceb`'s `resume_parked` support for `ACTION_REQUIRED/ATS_REVIEW_READY` and `DRY_RUN_READY/READY_TO_SUBMIT`.
- Original retained browser must still be verified alive, unexpired, and on the same vacancy. An encrypted field backup alone is insufficient. Expired/lost sessions require the existing owner recovery process; this workflow cannot recreate them.
- Submission policy and owner URL dispatch must already be enabled, capacity/quota available, no conflicting/unknown execution, and no prior intent/submission. The controller rechecks these atomically. The workflow never changes policy, resets a task, issues a permit or retries a click.
- Existing `continuous-fill.yml` credentials (`CAREER_AGENT_DATA_TOKEN`, `CAREER_AGENT_PRIVATE_BUNDLE_KEY`, `CLOUD_CONTROL_API_KEY`), independent controller/runner credentials and GitHub dispatch token remain required. They are not copied into this new workflow.
- The automatically supplied `github.token` needs Actions read permission so the wrapper can track the exact delegated execution. No new token is required.

## What executes

The standalone entry point validates the exact review task, calls the existing owner `resume_parked` operation once with explicit consent, and obtains its existing durable dispatch ID. The controller dispatches `continuous-fill.yml`; the deployed runtime owns original-tab continuation, fresh vacancy/eligibility checks, mandatory fields/resume verification, the one-use permit, final click and employer confirmation.

The wrapper uses a **different concurrency group** from the browser executor to avoid deadlocking the child workflow. Its green submission result requires both the exact task's controller `SUBMITTED/SUBMITTED` state and the matching child workflow's successful completion. The event gateway only accepts `SUBMITTED` with a `CONFIRMED` submission intent; existing bootstrap verifies the receipt and encrypted-state persistence before completing that submission path successfully. A green read-only check or an accepted queue request is never reported as a submission.

If CAPTCHA, login, unresolved fields, lost browser, quota, stale identity, prior intent, receipt/persistence failure or timeout prevents completion, it stops without replay. Review the existing dashboard and linked execution. It waits at most seven minutes; pending work is not cancelled or automatically retried.

## Validation

`python -m unittest discover -s tests -p test_submit_only.py -v`

Tests exercise the actual helper with injected controller/GitHub responses. They cover consent, both review states, exact identity, lost/expired browsers, quota, uncertain tasks, one POST only, acknowledgement loss, receipt/state and execution-result gates, timeout and credential separation. They are not evidence of a live employer submission. No live task is selected or submitted just to test installation of this workflow.
