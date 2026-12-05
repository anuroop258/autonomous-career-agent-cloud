"""One-time readiness audit of the actual deployed private engine and state.

No job submission, external upload, account creation, dashboard sync, or state push.
Public logs contain only aggregate counts and fixed status codes.
"""
from __future__ import annotations
import argparse, asyncio, contextlib, hashlib, io, json, logging, os, re, shutil, sys, tempfile, time, zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit
import private_bundle
from verify_private_state import archive_snapshot

EXPECTED_ENGINE="8eeafe605e8ed0698dd3a0cc2f68b3f653e896ac24509490410391343516034b"
PUBLIC=Path(__file__).resolve().parents[1]
PORTALS={
 "naukri":(("naukri.com",),"https://www.naukri.com/mnjuser/profile"),
 "indeed":(("indeed.com",),"https://profile.indeed.com/"),
 "linkedin":(("linkedin.com",),"https://www.linkedin.com/feed/"),
}
BOARDS=[
 ("greenhouse","redwoodsoftware","Redwood Software",["job-boards.greenhouse.io","boards.greenhouse.io"]),
 ("greenhouse","globalhealthcareexchangeinc","GHX",["job-boards.greenhouse.io","boards.greenhouse.io"]),
 ("greenhouse","doordashindia","DoorDash India",["job-boards.greenhouse.io","boards.greenhouse.io"]),
 ("greenhouse","truveta","Truveta",["job-boards.greenhouse.io","boards.greenhouse.io"]),
 ("lever","ttecdigital","TTEC Digital",["jobs.lever.co"]),
 ("lever","beghouconsulting","Beghou Consulting",["jobs.lever.co"]),
 ("lever","matillion","Matillion",["jobs.lever.co"]),
 ("lever","pditechnologies","PDI Technologies",["jobs.lever.co"]),
 ("ashby","aiprise","AiPrise",["jobs.ashbyhq.com"]),
 ("ashby","ema","Ema",["jobs.ashbyhq.com"]),
 ("ashby","surveymonkey","SurveyMonkey",["jobs.ashbyhq.com"]),
]
# Same policy and boards as the previously reviewed event_registry.seed.json.
POLICY={"locations":["Hyderabad","Bangalore","Bengaluru"],"excluded_companies":["Creative Hands HR","Soul AI"],"minimum_score":55,"max_age_seconds":3600,"full_time_only":True,"profile_platform":"naukri","allow_bounded_new_listing":False,"max_snapshot_gap_seconds":300}

def belongs(host,domains):
    return any(host==d or host.endswith("."+d) for d in domains)

def trusted_url(url,domains):
    try:
        p=urlsplit(url)
        return p.scheme=="https" and p.port in (None,443) and not (p.username or p.password) and belongs(p.hostname or "",domains)
    except ValueError:
        return False

def filtered_state(state,domains):
    cookies=[]
    for c in state.get("cookies",[]):
        if not isinstance(c,dict) or not belongs(str(c.get("domain","")).lstrip("."),domains):continue
        expiry=c.get("expires",-1)
        if expiry not in (-1,0) and isinstance(expiry,(int,float)) and expiry<=time.time():continue
        cookies.append(c)
    origins=[o for o in state.get("origins",[]) if isinstance(o,dict) and trusted_url(o.get("origin",""),domains)]
    return {"cookies":cookies,"origins":origins}

async def inspect_session(portal,state):
    from playwright.async_api import async_playwright
    from src.application.ats.safety import visible_blocker
    domains,url=PORTALS[portal]
    filtered=filtered_state(state,domains)
    if not filtered["cookies"] and not filtered["origins"]:
        return "NO_CURRENT_PORTAL_STATE"
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(headless=True)
            context=await browser.new_context(storage_state=filtered,service_workers="block")
            # No cross-site requests, writes, form actions, or sign-in retries.
            async def route_request(route):
                if route.request.method in ("GET","HEAD") and trusted_url(route.request.url,domains):
                    await route.continue_()
                else:await route.abort()
            await context.route("**/*",route_request)
            await context.route_web_socket("**/*",lambda ws:ws.close())
            page=await context.new_page()
            response=await page.goto(url,wait_until="domcontentloaded",timeout=25000)
            status=response.status if response else 0
            if status in (401,403,429):return "PORTAL_ACCESS_RESTRICTED_"+str(status)
            if not trusted_url(page.url,domains):return "EXTERNAL_AUTH_OR_REDIRECT"
            block=await visible_blocker(page)
            if block:return block
            path=urlsplit(page.url).path.lower()
            if any(x in path for x in ("/login","/signin","/auth","/checkpoint","/challenge")) or await page.locator("input[type=password]:visible").count():
                return "LOGIN_REQUIRED"
            text=(await page.locator("body").inner_text(timeout=5000)).lower()
            if any(x in text for x in ("access denied","security check","unusual activity","request blocked")):return "PORTAL_ACCESS_RESTRICTED"
            # Strict markers, not a successful HTTP status alone.
            if portal=="naukri" and "/mnjuser/profile" in path and ("profile performance" in text or "resume headline" in text) and ("edit" in text or "update profile" in text):return "AUTHENTICATED_PROFILE_VISIBLE"
            if portal=="linkedin" and path.startswith("/feed") and ("my network" in text and "messaging" in text and "start a post" in text):return "AUTHENTICATED_FEED_VISIBLE"
            if portal=="indeed" and "profile.indeed.com"==urlsplit(page.url).hostname and ("edit profile" in text or "profile settings" in text) and "resume" in text:return "AUTHENTICATED_PROFILE_VISIBLE"
            return "AUTHENTICATION_UNCONFIRMED"
    except Exception as exc:
        return "SESSION_PROBE_"+type(exc).__name__

async def inspect_candidate(event,root):
    from playwright.async_api import async_playwright
    from src.application.ats.adapters import ADAPTERS,detect_ats
    from src.application.ats.preview import same_target
    from src.application.ats.safety import visible_blocker
    from src.application.common.company_website_agent import CompanyWebsiteAgent
    target=event["target_url"];vendor=detect_ats(target)
    if vendor not in ADAPTERS:return {"status":"UNSUPPORTED_INSPECTION"}
    host=urlsplit(target).hostname
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(headless=True)
            context=await browser.new_context(service_workers="block")
            offline=False
            async def handle(route):
                # Before filling, permit only GET/HEAD to the exact official host.
                # After loading, no request whatsoever may leave the browser.
                if not offline and route.request.method in ("GET","HEAD") and trusted_url(route.request.url,(host,)):
                    await route.continue_()
                else:await route.abort()
            await context.route("**/*",handle)
            await context.route_web_socket("**/*",lambda ws:ws.close())
            page=await context.new_page()
            r=await page.goto(target,wait_until="domcontentloaded",timeout=25000)
            if r and r.status in (401,403,429):return {"status":"ATS_ACCESS_RESTRICTED"}
            if not same_target(target,page.url):return {"status":"ATS_TARGET_MISMATCH"}
            scope=await ADAPTERS[vendor].scope(page)
            block=await visible_blocker(scope)
            if block:return {"status":block}
            if await scope.locator("input[type=password]:visible").count():return {"status":"LOGIN_REQUIRED"}
            if not await scope.locator(ADAPTERS[vendor].form).count():return {"status":"NO_FORM_ON_DIRECT_TARGET"}
            # Do not click Apply/Next, upload to employer, accept terms, or submit.
            offline=True
            await context.set_offline(True)
            profile=root/"platforms"/event["profile_platform"]/"profile.json"
            if not profile.is_file():profile=root/"profile.json"
            engine=CompanyWebsiteAgent(dry_run=True,profile_path=str(profile),job_title=event["title"])
            engine.load_profile()
            await ADAPTERS[vendor].fill_known(scope,engine)
            return {"status":"OFFLINE_IDENTITY_FILL_PASSED" if engine.fields_filled else "NO_IDENTITY_FIELDS_FILLED","ats":vendor,"fields_filled":engine.fields_filled,"resume_uploaded":False,"applications_submitted":0}
    except Exception as exc:
        return {"status":"ATS_INSPECTION_"+type(exc).__name__}

def run(private_dir):
    bundle=private_dir/"career-agent-private.enc"
    archive=private_dir/"runner"/"engine-source.zip"
    original=bundle.read_bytes()
    key=os.environ["CAREER_AGENT_PRIVATE_BUNDLE_KEY"].encode("ascii")
    snapshot=archive_snapshot(original,key)
    if hashlib.sha256(archive.read_bytes()).hexdigest()!=EXPECTED_ENGINE:raise ValueError("engine digest mismatch")
    with tempfile.TemporaryDirectory(prefix="career-readiness-") as tmp:
        root=Path(tmp)/"engine";root.mkdir()
        with zipfile.ZipFile(archive) as z:
            if sum(x.file_size for x in z.infolist())>128*1024*1024:raise ValueError("oversized engine")
            for name in z.namelist():
                p=PurePosixPath(name)
                if p.is_absolute() or ".." in p.parts or "\\" in name:raise ValueError("unsafe engine path")
            z.extractall(root)
        private_bundle.decrypt(bundle,root,key)
        if not (root/"role_config.json").exists():shutil.copyfile(PUBLIC/"role_config.json",root/"role_config.json")
        sys.path.insert(0,str(root))
        # Reuse the existing dashboard projector; prepare payloads only in memory.
        import publish_dashboard_data as projector
        projector.ROOT=root
        payloads=projector.build_payloads()
        jobs=[j for payload in payloads for j in payload.get("jobs",[])]
        apps=[a for payload in payloads for a in payload.get("applications",[])]
        counts={"restored_files":len(snapshot),"existing_jobs":len(jobs),"existing_applications":len(apps),"existing_submitted":sum(bool(a.get("submitted_at")) for a in apps),"existing_job_refs_unique":len({j["job_ref"] for j in jobs})==len(jobs)}
        if not counts["existing_job_refs_unique"]:raise ValueError("duplicate job refs")
        del payloads,jobs,apps
        sessions={}
        for portal in ("naukri","indeed","linkedin","shine","timesjobs","glassdoor"):
            path=root/"cloud_private"/"sessions"/(portal+".json")
            if not path.is_file():sessions[portal]="MISSING";continue
            state=json.loads(path.read_text(encoding="utf-8"))
            if portal not in PORTALS:sessions[portal]="SAVED_NOT_LIVE_TESTED";continue
            sessions[portal]=asyncio.run(inspect_session(portal,state))
        from jd_matcher import JDMatcher
        from tools.official_job_discovery import endpoint,fetch_json,parse
        from tools.event_feed_bridge import candidate_event
        from tools.application_history_guard import prior_application
        matcher=JDMatcher(root)
        stats=Counter();errors={};reasons=Counter();events=[]
        for provider,board,company,hosts in BOARDS:
            try:
                rows=parse(provider,board,company,fetch_json(endpoint(provider,board)),set(hosts))
                stats["boards_refreshed"]+=1;stats["official_listings"]+=len(rows)
                for row in rows:
                    # Independent diagnostic for actual matcher coverage, not an enqueue decision.
                    if any(re.search(r"(?<!\w)"+re.escape(c.casefold())+r"(?!\w)",row["location"].casefold()) for c in POLICY["locations"]):
                        stats["location_matches"]+=1
                        verdict=matcher.match(row["title"],row["description"])
                        if verdict.get("eligible") is True and verdict.get("experience_ok") is True and verdict.get("score",0)>=55:stats["matcher_passed"]+=1
                    now=datetime.now(timezone.utc)
                    event,reason=candidate_event(row,now.isoformat(),matcher,POLICY,now)
                    if not event:reasons[reason]+=1;continue
                    if prior_application(root,event):reasons["already_applied"]+=1;continue
                    events.append(event);stats["strict_preview_candidates"]+=1
            except Exception as exc:
                errors[provider+":"+board]=type(exc).__name__
            time.sleep(1)
        if events:
            candidate=asyncio.run(inspect_candidate(events[0],root))
        else:candidate={"status":"NO_FRESH_POLICY_ELIGIBLE_TARGET","applications_submitted":0}
        if bundle.read_bytes()!=original:raise ValueError("original ciphertext changed")
        return {"state_projection":counts,"sessions":sessions,"feed_audit":dict(stats),"feed_errors":errors,"policy_rejections":dict(reasons),"candidate_preview":candidate,"applications_submitted":0,"production_writes":0}
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--private-dir",required=True,type=Path);args=ap.parse_args()
    # Never expose raw engine logs, URLs, identity answers, profile paths, or errors.
    try:
        logging.disable(logging.CRITICAL)
        with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
            result=run(args.private_dir.resolve())
    except Exception as exc:
        print("READINESS_AUDIT_FAILED",type(exc).__name__);return 1
    print("READINESS_AUDIT",json.dumps(result,sort_keys=True))
    return 0
if __name__=="__main__":raise SystemExit(main())
