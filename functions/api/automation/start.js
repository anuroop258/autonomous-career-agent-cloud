const PORTALS = new Set(["naukri", "indeed", "linkedin", "shine", "timesjobs", "glassdoor"]);
const now = () => new Date().toISOString();
export async function onRequestPost({ request, env }) {
  // Until a shared native/event fence is deployed, never launch the legacy submission-capable runner alongside the V7 event worker.
  if (env.EVENT_PREVIEW_ENABLED === "1") return Response.json({detail:"Native cloud runs are paused while the event preview gateway is enabled; shared fencing is pending."},{status:409});
  if (!env.DB || !env.GH_DISPATCH_TOKEN || !env.GH_REPO_OWNER || !env.GH_REPO_NAME) {
    return Response.json({ detail: "Cloud automation is not configured. Check the D1 binding, GH_DISPATCH_TOKEN, GH_REPO_OWNER and GH_REPO_NAME in Cloudflare Production settings." }, { status: 503 });
  }
  let body; try { body = await request.json(); } catch { return Response.json({ detail: "Request body must be JSON" }, { status: 400 }); }
  const portal = String(body.portal || "").toLowerCase();
  const maxJobs = Number.parseInt(String(body.max_jobs ?? "1"), 10);
  if (!PORTALS.has(portal)) return Response.json({ detail: "Unsupported portal" }, { status: 400 });
  if (!Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > 5) return Response.json({ detail: "max_jobs must be from 1 to 5 on the free cloud runner" }, { status: 400 });
  if (body.confirmed !== true) return Response.json({ detail: "Confirm the selected portal and target before starting" }, { status: 400 });
  // D1 reserves the single active native runner atomically, including concurrent requests.
  const taskId = crypto.randomUUID(); const timestamp = now();
  try {
    const results = await env.DB.batch([
      env.DB.prepare("INSERT INTO tasks (task_id,portal,max_jobs,status,requested_at,updated_at) SELECT ?,?,?,'queued',?,? WHERE NOT EXISTS (SELECT 1 FROM tasks WHERE status IN ('queued','running','stopping'))").bind(taskId, portal, maxJobs, timestamp, timestamp),
      env.DB.prepare("INSERT INTO task_details(task_id,operation,job_ref,created_at) SELECT task_id,'job_search','',? FROM tasks WHERE task_id=?").bind(timestamp,taskId),
    ]);
    if (!results.every(r=>r.success)) throw Error("Task reservation failed");
    if (results[0].meta?.changes!==1) return Response.json({detail:"Another native cloud run is active. Wait until it finishes."},{status:409});
  } catch {
    return Response.json({ detail: "D1 task_details schema is missing. Run the complete free-cloud-control/schema.sql before starting a cloud job." }, { status: 503 });
  }
  const owner = env.GH_REPO_OWNER; const repo = env.GH_REPO_NAME; const workflow = env.GH_WORKFLOW_FILE || "free-cloud-run.yml";
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "careeragent-cloud-control" },
      body: JSON.stringify({ ref: "main", inputs: { operation: "job_search", job_ref: "", portal, max_jobs: String(maxJobs), request_id: taskId, confirm_submit: "YES" } }),
    });
  } catch {
    // A lost response is not proof of a failed dispatch. Keep the reservation
    // until the existing run reconciliation can establish the outcome.
    await env.DB.prepare("UPDATE tasks SET error=?,updated_at=? WHERE task_id=?").bind("GitHub dispatch outcome unknown; reconcile before retrying",now(),taskId).run();
    return Response.json({detail:"Dispatch outcome unknown. Do not start another run until reconciled.",task_id:taskId},{status:502});
  }
  if (response.status !== 204) {
    const error = `GitHub rejected workflow dispatch (HTTP ${response.status}). Check the Actions: write token permission and workflow file on main.`;
    await env.DB.prepare("UPDATE tasks SET status='failed',error=?,finished_at=?,updated_at=? WHERE task_id=?").bind(error, now(), now(), taskId).run();
    return Response.json({ detail: error }, { status: 502 });
  }
  return Response.json({ ok: true, task_id: taskId, portal, max_jobs: maxJobs, status: "queued" }, { status: 202 });
}
