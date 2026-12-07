"""Exercise the real production bundle in Chromium, with isolated API fixtures.
No production passwords, real applications, remote provider calls or job data."""
import json, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(["python","-m","http.server","4173","--bind","127.0.0.1","--directory",str(root/"dist")],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
# Loopback is intentionally the local workspace. Use a test hostname routed to local Chromium.
try:
    for _ in range(30):
        try:
            urllib.request.urlopen("http://127.0.0.1:4173/",timeout=1).close();break
        except OSError:time.sleep(.3)
    else:raise RuntimeError("fixture server unavailable")
    state={"enabled":False,"queue":[],"calls":[],"batch_enabled":False,"manual_ready":False,"paths":[],"portal_calls":[],"event_unavailable":False,"event_unauthorized":False}
    with sync_playwright() as p:
        browser=p.chromium.launch(args=["--no-sandbox","--host-resolver-rules=MAP careeragent.test 127.0.0.1","--no-proxy-server"])
        page=browser.new_page()
        page.on("dialog",lambda d:d.accept())
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        def route(r):
            req=r.request;path=req.url.split("/api/",1)[1].split("?")[0]
            body=req.post_data_json if req.method=="POST" else {}
            state["paths"].append(path)
            if path=="owner/automation":
                response={"mode":"validation_only","applications_enabled":False,"validation_enabled":False,"utc_day":"2026-12-06","providers":{"github":True,"railway":True,"apify":False},"runs":[],"tasks":[],"queue_available":True,"credits_measured":False,"automatic_scheduling_enabled":False,"native_portals":{},"portal_sessions":{"naukri":{"saved_at":1796536800}},"portal_browser_configured":True,"portal_browser_mode_blocked":False,"native_mode_blocked":True}
            elif path=="owner/browser-workspace":
                state["portal_calls"].append(body)
                response={"url":"https://autonomous-career-agent-private-data-production.up.railway.app/workspace/#"+"a"*50,"mode":"login_only","expires_in":60}
            elif path=="owner/assistance-draft":
                response={"available":True,"saved_at":int(time.time()),"expires_at":int(time.time())+120,"fields":[{"label":"Example field","kind":"text","value":"Fixture saved answer"}]}
            elif path=="owner/event":
                if req.method=="GET" and state["event_unauthorized"]:
                    r.fulfill(status=401,content_type="application/json",body=json.dumps({"detail":"Unauthorized"}));return
                if req.method=="GET" and state["event_unavailable"]:
                    r.fulfill(status=503,content_type="application/json",body=json.dumps({"detail":"Temporary status failure"}));return
                if req.method=="POST":
                    state["calls"].append(body)
                    if body["action"] in ("start_master","stop_master"):
                        state["enabled"]=body["action"]=="start_master";response={"enabled":state["enabled"],"submission_enabled":state["enabled"]}
                    elif body["action"]=="enqueue_url_batch":
                        state["queue"]=[{"task_id":str(i),"title":"Fixture vacancy","company":"Fixture","state":"QUEUED","outcome":None,"origin":"manual","target_url":u,"stop_requested":False,"updated_at":1796536800} for i,u in enumerate(body["urls"])]
                        response={"queued":len(state["queue"]),"results":[{"url":t["target_url"],"state":"QUEUED"} for t in state["queue"]],"dispatch":{"status":"accepted"}}
                    else:response={"state":"CANCELLED"}
                else:
                    response={"available":True,"manual_enabled":True,"owner_url_batch_enabled":state["batch_enabled"],"continuous":{"enabled":state["enabled"],"operational":False,"health":[]},"tasks":state["queue"],"counts":{"QUEUED":len(state["queue"])},"dispatch":{"schema_ready":True,"continuous_ready":True,"manual_ready":state["manual_ready"],"active":None,"used_24h":0,"daily_limit":5},"submission":{"available":True,"enabled":state["enabled"],"daily_cap":5}}
            else:response={}
            r.fulfill(status=200,content_type="application/json",body=json.dumps(response))
        page.route("**/api/**",route)
        page.context.route("https://autonomous-career-agent-private-data-production.up.railway.app/workspace/",lambda r:r.fulfill(status=200,content_type="text/html",body="<title>Private cloud browser fixture</title>"))
        page.goto("http://careeragent.test:4173/#/recruiters")
        page.get_by_label("Automation password").fill("fixture-only")
        page.get_by_role("button",name="Unlock automation").click()
        expect(page.get_by_role("heading",name="Autonomous CareerAgent")).to_be_visible()
        page.get_by_role("button",name="Settings",exact=True).click()
        for title,portal in [("Naukri","naukri"),("LinkedIn","linkedin"),("Indeed","indeed")]:
            card=page.get_by_role("article",name=title+" portal controls")
            expect(card.get_by_role("button",name="Start native automation")).to_be_disabled()
            with page.expect_popup() as pop:
                card.get_by_role("button",name="Open "+title+" cloud browser").click()
            popup=pop.value
            popup.wait_for_url("https://autonomous-career-agent-private-data-production.up.railway.app/workspace/#"+"a"*50)
            expect(popup).to_have_title("Private cloud browser fixture")
            popup.close()
        assert state["portal_calls"]==[{"portal":"naukri","login_only":True},{"portal":"linkedin","login_only":True},{"portal":"indeed","login_only":True}],state["portal_calls"]
        expect(page.get_by_role("article",name="Naukri portal controls").get_by_text("Encrypted login saved",exact=False)).to_be_visible()

        page.get_by_role("button",name="Overview",exact=True).click()
        state["paths"].clear() # explicit portal popups above are permitted; queue must open none
        page.get_by_role("button",name="Start cloud automation").click()
        expect(page.get_by_role("button",name="Stop cloud automation")).to_be_enabled()
        assert state["calls"][0]=={"action":"start_master","confirm_submit":True,"daily_cap":5}
        page.get_by_role("button",name="Settings",exact=True).click()
        expect(page.get_by_role("article",name="Naukri portal controls").get_by_role("button",name="Open Naukri cloud browser")).to_be_enabled()
        page.get_by_role("button",name="Overview",exact=True).click()
        page.get_by_role("button",name="Stop cloud automation").click()
        expect(page.get_by_role("button",name="Start cloud automation")).to_be_enabled()
        page.get_by_role("button",name="Job queue",exact=True).click()
        page.get_by_label("Exact application URL").fill("https://jobs.example.org/one\nhttps://jobs.example.org/two")
        queue_button=page.get_by_role("button",name="Queue URLs (fill only)")
        expect(queue_button).to_be_disabled()
        expect(page.get_by_role("button",name="Start cloud execution (submit)")).to_be_disabled()
        expect(page.get_by_text("No interactive browser will be launched as a fallback.",exact=False)).to_be_visible()
        page.locator("form").filter(has=page.get_by_label("Exact application URL")).evaluate("(form) => form.requestSubmit()")
        expect(page.get_by_text("Cloud URL queue unavailable. No browser opened and no application started.")).to_be_visible()
        assert len(browser.contexts[0].pages)==1
        assert not any(b["action"]=="enqueue_url_batch" for b in state["calls"])
        state["batch_enabled"]=True
        state["manual_ready"]=True
        expect(queue_button).to_be_enabled(timeout=12000)
        queue_button.click()
        assert len(browser.contexts[0].pages)==1
        expect(page.get_by_label("Batch results")).to_be_visible()
        expect(page.get_by_label("Batch results").get_by_text("QUEUED",exact=True)).to_have_count(2)
        page.get_by_role("button",name="Activity",exact=True).click()
        page.get_by_label("Filter application history").select_option("SUBMITTED")
        expect(page.get_by_text("No matching recent tasks.")).to_be_visible()
        assert [b["action"] for b in state["calls"]]==["start_master","stop_master","enqueue_url_batch"],state["calls"]
        assert "owner/browser-workspace" not in state["paths"]
        assert "owner/observe" not in state["paths"]
        assert len(browser.contexts[0].pages)==1
        assert len(state["portal_calls"])==3
        assert not errors,errors
        page.get_by_role("button",name="Needs assistance",exact=True).click()
        expect(page.get_by_role("heading",name="Action required")).to_be_visible()
        page.get_by_role("button",name="Overview",exact=True).click()
        state["queue"]=[{"task_id":"saved-fixture","title":"Saved vacancy","company":"Fixture","state":"ACTION_REQUIRED","outcome":"ATS_REVIEW_READY","origin":"manual","target_url":"https://jobs.lever.co/fixture/example","stop_requested":False,"updated_at":int(time.time()),"draft_available":True,"retained_browser":{"available":True,"last_seen":int(time.time()),"expires_at":int(time.time())+120,"reason":"ATS_REVIEW_READY"}}]
        page.get_by_role("button",name="View current and saved applications").click()
        card=page.get_by_role("article",name="Saved vacancy activity")
        expect(card.get_by_role("button",name="View saved form state")).to_be_enabled(timeout=12000)
        card.get_by_role("button",name="View saved form state").click()
        expect(card.get_by_text("Fixture saved answer")).to_be_visible()
        state["event_unavailable"]=True
        expect(page.get_by_text("Live status temporarily unavailable.",exact=False)).to_be_visible(timeout=12000)
        expect(card.get_by_text("Fixture saved answer")).to_be_visible()
        expect(card.get_by_role("button",name="Open original saved browser")).to_be_disabled()
        expect(card.get_by_role("button",name="View saved form state")).to_be_disabled()
        state["event_unavailable"]=False
        expect(card.get_by_role("button",name="View saved form state")).to_be_enabled(timeout=12000)
        expect(card.get_by_text("Fixture saved answer")).to_be_visible()
        state["event_unauthorized"]=True
        expect(card).to_have_count(0,timeout=12000)
        expect(card.get_by_text("Fixture saved answer")).to_have_count(0)
        page.screenshot(path="automation-fixture.png",full_page=True)
        browser.close()
    print("AUTOMATION_BROWSER_FIXTURE_PASS")
finally:
    server.terminate();server.wait(timeout=5)
