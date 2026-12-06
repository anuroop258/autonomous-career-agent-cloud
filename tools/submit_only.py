"""Owner-authorized continuation through the existing controller; never a browser executor."""
from __future__ import annotations
import argparse, json, os, re, time, urllib.error, urllib.request
from pathlib import Path
from urllib.parse import urlsplit

ORIGIN = 'https://autonomous-career-agent-cloud.pages.dev'
REPO = 'anuroop258/autonomous-career-agent-cloud'
UUID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z')
REVIEW = {('ACTION_REQUIRED', 'ATS_REVIEW_READY'), ('DRY_RUN_READY', 'READY_TO_SUBMIT')}

class Stop(RuntimeError):
    """Fixed, non-secret diagnostic safe to report in Actions."""

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None

class Client:
    def __init__(self, password, github_token):
        self.password, self.github_token = password, github_token
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, destination, body=None):
        # Each credential is confined to its own fixed service. No redirect retries.
        if destination == 'owner':
            url = ORIGIN + '/api/owner/event'
            headers = {'X-Automation-Password': self.password, 'Origin': ORIGIN}
        elif destination == 'runs' and body is None:
            url = 'https://api.github.com/repos/' + REPO + '/actions/workflows/continuous-fill.yml/runs?event=workflow_dispatch&per_page=100'
            headers = {'Authorization': 'Bearer ' + self.github_token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}
        else:
            raise Stop('INVALID_DESTINATION')
        req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
            headers={**headers, 'Content-Type': 'application/json', 'User-Agent': 'CareerAgent-submit-only/1', 'Cache-Control': 'no-store'},
            method='GET' if body is None else 'POST')
        try:
            with self.opener.open(req, timeout=15) as response:
                raw = response.read(1_000_001)
                if len(raw) > 1_000_000: raise Stop('RESPONSE_TOO_LARGE')
                result = json.loads(raw)
                if not isinstance(result, dict): raise Stop('INVALID_RESPONSE')
                return result
        except urllib.error.HTTPError as exc:
            raise Stop('OWNER_HTTP_' + str(exc.code) if destination == 'owner' else 'GITHUB_HTTP_' + str(exc.code)) from None
        except (OSError, ValueError):
            raise Stop('REQUEST_ACKNOWLEDGEMENT_UNAVAILABLE') from None

def validate_identity(task_id, expected_url):
    if not UUID.fullmatch(task_id): raise Stop('INVALID_TASK_ID')
    try:
        u = urlsplit(expected_url)
        if u.scheme != 'https' or u.hostname not in {'jobs.ashbyhq.com', 'jobs.lever.co', 'boards.greenhouse.io', 'job-boards.greenhouse.io'} or u.username or u.password or u.port or u.query or u.fragment or not u.path.strip('/'):
            raise ValueError()
        if not expected_url.isascii() or any(ord(c) <= 32 or ord(c) == 127 for c in expected_url) or '\\' in expected_url: raise ValueError()
    except ValueError:
        raise Stop('UNSUPPORTED_EXACT_VACANCY_URL') from None

def exact_task(snapshot, task_id, expected_url):
    if snapshot.get('available') is not True: raise Stop('OWNER_LEDGER_UNAVAILABLE')
    tasks = snapshot.get('tasks')
    if not isinstance(tasks, list): raise Stop('OWNER_LEDGER_UNAVAILABLE')
    found = [t for t in tasks if isinstance(t, dict) and t.get('task_id') == task_id]
    if len(found) != 1: raise Stop('EXACT_TASK_NOT_VISIBLE')
    task = found[0]
    if task.get('target_url') != expected_url: raise Stop('VACANCY_IDENTITY_CHANGED')
    return task

def preflight(snapshot, task_id, expected_url, now=None):
    validate_identity(task_id, expected_url)
    task = exact_task(snapshot, task_id, expected_url)
    if (task.get('state'), task.get('outcome')) not in REVIEW or task.get('stop_requested') is not False:
        raise Stop('APPLICATION_NOT_REVIEW_READY')
    retained = task.get('retained_browser') or {}
    expires = retained.get('expires_at')
    if retained.get('available') is not True or type(expires) is not int or expires <= (time.time() if now is None else now):
        raise Stop('ORIGINAL_RETAINED_BROWSER_UNAVAILABLE')
    policy, dispatch = snapshot.get('submission') or {}, snapshot.get('dispatch') or {}
    if policy.get('available') is not True or policy.get('enabled') is not True:
        raise Stop('EXISTING_SUBMISSION_POLICY_DISABLED')
    if dispatch.get('schema_ready') is not True or dispatch.get('manual_ready') is not True or dispatch.get('active'):
        raise Stop('DISPATCH_NOT_AVAILABLE')
    used, limit = dispatch.get('used_24h'), dispatch.get('daily_limit')
    if type(used) is not int or type(limit) is not int or not 1 <= limit <= 5 or used >= limit:
        raise Stop('DAILY_DISPATCH_LIMIT_UNAVAILABLE_OR_REACHED')
    if any(t.get('state') in {'QUEUED', 'CLAIMED', 'UNKNOWN_OUTCOME'} for t in snapshot['tasks']):
        raise Stop('OTHER_EXECUTION_OR_UNKNOWN_OUTCOME')
    return task

def follow(client, task_id, expected_url, dispatch_id, *, seconds=420, clock=time.monotonic, sleep=time.sleep):
    deadline = clock() + seconds
    while clock() < deadline:
        task = exact_task(client.request('owner'), task_id, expected_url)
        runs = client.request('runs').get('workflow_runs', [])
        matches = [r for r in runs if r.get('display_title') == 'Continuous fill ' + dispatch_id and r.get('event') == 'workflow_dispatch' and r.get('head_branch') == 'main']
        if len(matches) > 1: raise Stop('EXECUTION_RUN_AMBIGUOUS')
        if matches and matches[0].get('status') == 'completed':
            run = matches[0]
            if run.get('conclusion') != 'success': raise Stop('EXISTING_EXECUTION_WORKFLOW_FAILED_NO_RETRY')
            # The gateway sets SUBMITTED only from a CONFIRMED submission intent.
            # Existing bootstrap exits successfully for that path only after private-state persistence.
            if task.get('state') == 'SUBMITTED' and task.get('outcome') == 'SUBMITTED':
                ident = run.get('id')
                if type(ident) is not int or ident <= 0: raise Stop('EXECUTION_RUN_ID_INVALID')
                return {'status': 'SUBMITTED', 'task_id': task_id, 'execution_run_id': ident}
            raise Stop('NO_CONFIRMED_EMPLOYER_SUBMISSION')
        if task.get('state') in {'UNKNOWN_OUTCOME', 'BLOCKED', 'CANCELLED', 'ACTION_REQUIRED', 'DRY_RUN_READY'}:
            raise Stop('APPLICATION_REQUIRES_REVIEW_NO_RETRY')
        sleep(min(10, max(0, deadline-clock())))
    raise Stop('EXECUTION_STILL_PENDING_NO_RETRY')

def execute(client, task_id, expected_url, *, operation, confirm_submit, confirm_no_submission, run_attempt='1', seconds=420):
    if operation not in {'verify_only', 'submit'}: raise Stop('INVALID_OPERATION')
    if operation == 'submit' and (confirm_submit != 'YES' or confirm_no_submission is not True or run_attempt != '1'):
        raise Stop('FRESH_EXPLICIT_OWNER_AUTHORIZATION_REQUIRED')
    preflight(client.request('owner'), task_id, expected_url)
    if operation == 'verify_only': return {'status': 'VERIFIED_NO_MUTATION', 'task_id': task_id}
    # c0773ceb: requeue the same review task with owner consent, check live original
    # browser, and wake the existing atomic dispatch. Never issue permits here.
    try:
        ack = client.request('owner', {'action': 'resume_parked', 'task_id': task_id, 'confirm_no_submission': True, 'confirm_submit': True})
    except Stop:
        raise Stop('AUTHORIZATION_ACK_UNCERTAIN_INSPECT_TASK_DO_NOT_RERUN') from None
    if ack.get('queued') is not True or ack.get('task_id') != task_id:
        raise Stop('AUTHORIZATION_NOT_ACKNOWLEDGED_NO_RETRY')
    dispatch = ack.get('dispatch') or {}
    dispatch_id = dispatch.get('dispatch_id', '')
    if dispatch.get('status') != 'accepted' or dispatch.get('scope') != 'manual' or not isinstance(dispatch_id, str) or not UUID.fullmatch(dispatch_id):
        raise Stop('TASK_QUEUED_DISPATCH_NOT_CONFIRMED_INSPECT_DO_NOT_RETRY')
    return follow(client, task_id, expected_url, dispatch_id, seconds=seconds)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--operation', choices=['verify_only','submit'], default='verify_only')
    p.add_argument('--task-id', required=True); p.add_argument('--expected-url', required=True)
    args = p.parse_args(); status = 'NOT_EXECUTED'; result = None
    try:
        if os.environ.get('GITHUB_ACTOR') != 'anuroop258': raise Stop('REPOSITORY_OWNER_REQUIRED')
        password = os.environ.get('AUTOMATION_PASSWORD', '')
        if not password: raise Stop('EXISTING_OWNER_PASSWORD_SECRET_REQUIRED')
        if args.operation == 'submit' and not os.environ.get('GITHUB_TOKEN'): raise Stop('ACTIONS_READ_TOKEN_REQUIRED')
        result = execute(Client(password, os.environ.get('GITHUB_TOKEN','')), args.task_id, args.expected_url,
            operation=args.operation, confirm_submit=os.environ.get('CONFIRM_SUBMIT','NO'),
            confirm_no_submission=os.environ.get('CONFIRM_NO_SUBMISSION') == 'true', run_attempt=os.environ.get('GITHUB_RUN_ATTEMPT',''), seconds=420)
        status = result['status']; print('SUBMIT_ONLY_RESULT', json.dumps(result, sort_keys=True)); return 0
    except Stop as exc:
        status = str(exc); print('SUBMIT_ONLY_STOPPED', status); return 1
    except Exception:
        status = 'UNEXPECTED_ERROR_INSPECT_TASK_DO_NOT_RETRY'; print('SUBMIT_ONLY_STOPPED', status); return 1
    finally:
        if os.environ.get('GITHUB_STEP_SUMMARY'):
            text = '## Submit-only result\n\n`' + status + '`\n\n'
            if result and result.get('execution_run_id'):
                text += '[Existing execution and receipt verification](https://github.com/' + REPO + '/actions/runs/' + str(result['execution_run_id']) + ')\n'
            text += '\nVerification does not submit. An accepted request is not a receipt. Do not rerun an uncertain submission.\n'
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f: f.write(text)

if __name__ == '__main__': raise SystemExit(main())
