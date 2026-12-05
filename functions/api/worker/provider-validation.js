// Staged, manually invoked synthetic checks only. Existing production job dispatch is untouched.
const PROVIDERS = new Set(["github", "apify", "railway"]);
const reply = (body, status=200) => Response.json(body, {status, headers: {"Cache-Control":"no-store"}});

function requestSpec(provider, env, id) {
  const validation = {operation:"validate"};
  if (provider === "github") {
    if (env.GH_REPO_OWNER !== "anuroop258" || env.GH_REPO_NAME !== "autonomous-career-agent-cloud" ||
        (env.GH_WORKFLOW_FILE || "free-cloud-run.yml") !== "free-cloud-run.yml" || !env.GH_DISPATCH_TOKEN)
      throw new Error("GitHub dispatch configuration missing or not approved");
    return {url:"https://api.github.com/repos/anuroop258/autonomous-career-agent-cloud/actions/workflows/free-cloud-run.yml/dispatches",
      key:env.GH_DISPATCH_TOKEN, timeout:15000, body:{ref:"main",inputs:{operation:"smoke_test",job_ref:"",portal:"naukri",max_jobs:"1",request_id:id,confirm_submit:"NO"}}};
  }
  if (provider === "apify") {
    const actor=String(env.APIFY_VALIDATION_ACTOR_ID || "");
    if (!/^[A-Za-z0-9]{17}$/.test(actor) || !env.APIFY_VALIDATION_TOKEN)
      throw new Error("Apify validation credentials missing");
    const params=new URLSearchParams({build:"0.0.2",timeout:"180",memory:"1024",maxTotalChargeUsd:"0.10",restartOnError:"false",forcePermissionLevel:"LIMITED_PERMISSIONS",outputRecordKey:"OUTPUT"});
    return {url:"https://api.apify.com/v2/actors/"+actor+"/run-sync?"+params,key:env.APIFY_VALIDATION_TOKEN,timeout:210000,body:validation};
  }
  if (provider === "railway") {
    let origin;
    try {origin=new URL(env.RAILWAY_RUNNER_URL || "");} catch {throw new Error("Railway validation URL missing");}
    if (origin.protocol!=="https:" || !/^[a-z0-9-]+\.up\.railway\.app$/.test(origin.hostname) ||
        origin.port || origin.username || origin.password || origin.pathname!=="/" || origin.search || origin.hash ||
        String(env.RAILWAY_RUNNER_API_KEY || "").length<32)
      throw new Error("Railway HTTPS origin or private key invalid");
    return {url:origin.origin+"/validate",key:env.RAILWAY_RUNNER_API_KEY,timeout:90000,body:validation};
  }
  throw new Error("Unsupported provider");
}

function bindingDiagnostics(env) {
  const flag = env.PROVIDER_VALIDATION_ENABLED;
  let railwayConfigured = false;
  let legacyRedirectSupported = true;
  try { new Request("https://example.com", {redirect:"error"}); } catch { legacyRedirectSupported = false; }
  try { requestSpec("railway", env, "diagnostic-only"); railwayConfigured = true; } catch {}
  return {
    revision: "provider-bindings-v4",
    legacy_redirect_error_supported: legacyRedirectSupported,
    deployment_commit: /^[a-f0-9]{40}$/.test(env.CF_PAGES_COMMIT_SHA || "") ? env.CF_PAGES_COMMIT_SHA : null,
    enable_flag_present: flag !== undefined,
    enable_flag_type: typeof flag,
    enable_flag_exact_one: flag === "1",
    enable_flag_whitespace_mismatch: typeof flag === "string" && flag !== "1" && flag.trim() === "1",
    database_bound: Boolean(env.DB),
    railway_configured: railwayConfigured,
  };
}

export async function onRequestPost({request,env}) {
  if (env.PROVIDER_VALIDATION_ENABLED !== "1") return reply({detail:"Provider validation is disabled"},503);
  if (!env.DB) return reply({detail:"Validation ledger is not configured"},503);
  let body;
  try {body=await request.json();} catch {return reply({detail:"Invalid JSON"},400);}
  if (!body || typeof body!=="object" || Array.isArray(body) ||
      Object.keys(body).some(key=>!["provider","confirm_validation","resume_synthetic_request_id"].includes(key)) ||
      !PROVIDERS.has(body.provider) || body.confirm_validation!==true)
    return reply({detail:"Explicit provider and confirm_validation=true required; only synthetic validation is supported"},400);
  const provider=body.provider;
  // Incident-specific recovery for this fixed synthetic-only fixture. Preserve prior
  // outcomes in log_events; this route cannot invoke applications. No general failover.
  const recoveryId = "provider-smoke-290e6db8-2b29-4218-a593-4a6b6821a0a2";
  const resume = body.resume_synthetic_request_id !== undefined;
  let legacyRedirectRejected = false;
  try { new Request("https://example.com", {redirect:"error"}); } catch { legacyRedirectRejected = true; }
  if (resume && (body.provider !== "railway" || body.resume_synthetic_request_id !== recoveryId || !legacyRedirectRejected))
    return reply({detail:"Pre-dispatch recovery is not established; no provider invoked"},409);
  const id=resume ? recoveryId : "provider-smoke-"+crypto.randomUUID();
  const stamp=new Date().toISOString();
  const day=stamp.slice(0,10);
  let spec;
  try {spec=requestSpec(provider,env,id);} catch(e) {return reply({detail:e.message},503);}
  // Wake a sleeping Railway service with a read-only readiness probe first.
  if (provider === "railway") {
    try {
      const readiness = await fetch(new URL("/health",spec.url), {redirect:"manual",signal:AbortSignal.timeout(90000)});
      const health = readiness.ok ? await readiness.json() : null;
      if (health?.status !== "ready" || health?.applications_enabled !== false)
        return reply({detail:"Railway is not ready; no validation invoked"},503);
    } catch { return reply({detail:"Railway readiness unavailable; no validation invoked"},503); }
  }
  // Reserve before dispatch. The primary key prevents concurrent requests from using the same daily slot.
  // An ambiguous network result still consumes the slot. No automatic retry or provider switching.
  try {
    let result;
    if (resume) {
      const condition = "day_utc=? AND provider=? AND request_id=? AND status='unknown' AND (http_status IS NULL OR http_status=503)";
      const results = await env.DB.batch([
        env.DB.prepare("INSERT INTO log_events(run_id,event_type,platform,payload_json,created_at) SELECT request_id,'synthetic_validation_recovery',provider,json_object('prior_status',status,'prior_http_status',http_status,'prior_updated_at',updated_at,'scope','synthetic_only'),? FROM provider_validation_runs WHERE "+condition).bind(stamp,day,provider,id),
        env.DB.prepare("UPDATE provider_validation_runs SET status='reserved',http_status=NULL,updated_at=? WHERE "+condition).bind(stamp,day,provider,id)
      ]);
      if (!results.every(r=>r.success)) throw new Error("Recovery audit failed");
      result=results[1];
    } else result=await env.DB.prepare("INSERT OR IGNORE INTO provider_validation_runs(day_utc,provider,request_id,status,created_at,updated_at) VALUES(?,?,?,'reserved',?,?)").bind(day,provider,id,stamp,stamp).run();
    if (!result.success) return reply({detail:"Validation ledger rejected the reservation"},503);
    if (result.meta?.changes!==1) return reply({detail:"Daily validation slot already used; inspect the ledger before another attempt"},409);
  } catch {return reply({detail:"Validation ledger unavailable; no provider invoked"},503);}
  let status="unknown", http=null;
  try {
    const response=await fetch(spec.url,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(spec.timeout),
      headers:{Authorization:"Bearer "+spec.key,Accept:"application/json","Content-Type":"application/json","User-Agent":"careeragent-cloud-validation"},body:JSON.stringify(spec.body)});
    http=response.status;
    if ([301,302,303,307,308].includes(http)) status="unknown"; // Never follow or forward the key.
    else if (provider==="github" && http===204) status="accepted";
    else if (provider!=="github" && response.ok) {
      const result=await response.json();
      status=result?.status==="VALIDATION_PASSED" && result?.applications_submitted===0 ? "passed" : "failed";
    } else if (http>=400 && http<500 && http!==408) status="failed";
  } catch { /* The request may have been accepted upstream. Do not retry automatically. */ }
  try {
    const result=await env.DB.prepare("UPDATE provider_validation_runs SET status=?,http_status=?,updated_at=? WHERE day_utc=? AND provider=? AND request_id=?").bind(status,http,new Date().toISOString(),day,provider,id).run();
    if (!result.success || result.meta?.changes!==1) throw new Error("Ledger update failed");
  } catch {return reply({provider,request_id:id,status:"unknown",detail:"Provider may have executed; ledger update failed. Do not retry."},503);}
  return reply({provider,request_id:id,status,http_status:http,mode:"synthetic_validation_only",applications_enabled:false},
    status==="passed"?200:status==="accepted"?202:502);
}

export async function onRequestGet({env}) {
  if (!env.DB) return reply({detail:"Validation ledger unavailable"},503);
  try {
    const r=await env.DB.prepare("SELECT day_utc,provider,request_id,status,http_status,created_at,updated_at FROM provider_validation_runs ORDER BY created_at DESC LIMIT 30").all();
    if (!r.success) throw new Error("Ledger read failed");
    return reply({mode:"synthetic_validation_only",diagnostics:bindingDiagnostics(env),runs:r.results||[]});
  } catch {return reply({detail:"Validation ledger unavailable"},503);}
}
