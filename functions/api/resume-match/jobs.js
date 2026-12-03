import { json, allRows, cleanLimit } from "../../_lib/common.js";
import { RECENT_JOB_WHERE } from "../../_lib/catalogue-freshness.js";
// Public catalogue only; no owner-specific scores, application history, résumé or profile data.
export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ detail: "Job catalogue is not configured" }, 503);
  try {
    const u = new URL(request.url);
    const limit = cleanLimit(u.searchParams.get("limit"), 200, 200);
    const offset = Math.max(0, Number.parseInt(u.searchParams.get("offset") || "0", 10) || 0);
    if (offset > 20000) return json({ detail: "Catalogue offset limit exceeded" }, 400);
    return json(await allRows(env.DB, `SELECT id, job_ref, platform, source, title, company, location, description, url, discovered_at FROM jobs WHERE ${RECENT_JOB_WHERE} ORDER BY datetime(discovered_at) DESC, id ASC LIMIT ? OFFSET ?`, limit, offset));
  } catch { return json({ detail: "Job catalogue is unavailable" }, 503); }
}
