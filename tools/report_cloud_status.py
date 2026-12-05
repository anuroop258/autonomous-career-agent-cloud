"""Report workflow status without leaking credentials or response bodies."""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--status", choices=["queued", "running", "stopping", "failed", "cancelled", "completed"], required=True)
    ap.add_argument("--error", default="")
    ap.add_argument("--required", action="store_true", help="Fail when registration is not accepted")
    args = ap.parse_args()
    base = os.getenv("CLOUD_CONTROL_API_BASE", "").rstrip("/")
    key = os.getenv("CLOUD_CONTROL_API_KEY", "")
    task = os.getenv("CAREER_AGENT_TASK_ID", "")

    def failure(message):
        print(message, file=sys.stderr)
        return 1 if args.required else 0

    parsed = urllib.parse.urlsplit(base)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or not key or not task:
        return failure("Cannot report: invalid HTTPS control URL, missing API key or task ID.")
    payload = json.dumps({"task_id": task, "status": args.status, "error": args.error, "github_run_id": os.getenv("GITHUB_RUN_ID")}).encode()
    req = urllib.request.Request(base + "/api/worker/report", data=payload, method="POST", headers={
        "Content-Type": "application/json", "X-API-Key": key, "User-Agent": "career-agent-github-runner",
    })
    # Do not follow redirects carrying the internal integration key.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=8) as resp:
            result = json.loads(resp.read(65536))
            if not isinstance(result, dict) or result.get("ok") is not True or result.get("task_id") != task:
                return failure("Control API returned an invalid acknowledgement.")
            if args.required and result.get("status") != args.status:
                return failure("Control API did not acknowledge the requested active status.")
            print("Reported workflow status to control page.", resp.status)
    except urllib.error.HTTPError as exc:
        hints = {401: "Check the matching Cloudflare integration key.", 403: "Check access policy.", 404: "Check the API route and task registration.", 503: "Check the D1 binding and internal API secret."}
        return failure(f"Control status report rejected: HTTP {exc.code}. {hints.get(exc.code, 'Check the control endpoint.')}")
    except Exception as exc:
        return failure(f"Control status report failed ({type(exc).__name__}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
