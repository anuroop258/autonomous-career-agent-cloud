"""Run one owner-reserved Naukri task on Railway; no local browser or secret output."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import time
import urllib.request
import urllib.error

ORIGIN = "https://autonomous-career-agent-cloud.pages.dev"
REPO = "https://api.github.com/repos/anuroop258/autonomous-career-agent-private-data"
def request(url, token, payload=None, *, github=False, method=None):
    headers={"Content-Type":"application/json","User-Agent":"CareerAgent-Native-Naukri"}
    headers.update({"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json"} if github else {"X-API-Key":token})
    req=urllib.request.Request(url,data=None if payload is None else json.dumps(payload).encode(),headers=headers,method=method)
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs): return None
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=65) as r:
            return r.status,json.loads(r.read(12_000_000))
    except urllib.error.HTTPError as e:
        return e.code,{}
def same_blob(meta, data):
    sha=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    return meta.get('type')=='file' and meta.get('size')==len(data) and meta.get('sha')==sha

def main():
    task=os.environ["CAREER_AGENT_TASK_ID"]
    run=os.environ["GITHUB_RUN_ID"]
    if not re.fullmatch(r"[a-f0-9-]{36}",task) or not run.isdigit(): raise RuntimeError("Invalid native task")
    key=os.environ["CAREER_AGENT_PRIVATE_BUNDLE_KEY"]
    control=os.environ["CLOUD_CONTROL_API_KEY"]
    token=os.environ["CAREER_AGENT_DATA_TOKEN"]
    original=Path("private-data/career-agent-private.enc").read_bytes()
    endpoint=ORIGIN+"/api/worker/naukri-runtime"
    def call(action,**fields):
        return request(endpoint,control,{"action":action,"task_id":task,"workflow_run_id":run,**fields})
    try:
        status,_=call("start",private_bundle=original.decode("ascii"),bundle_key=key)
    except (OSError,TimeoutError):
        status=502
    if status not in (202,502,503,504,524): raise RuntimeError("Native start rejected")
    # A lost HTTP response must not launch another browser. Poll the same task.
    deadline=time.monotonic()+720
    result=None
    while time.monotonic()<deadline:
        try: code,body=call("poll")
        except (OSError,TimeoutError): code,body=503,{}
        if code==200 and body.get("task_id")==task and body.get("status")!="RUNNING":
            result=body;break
        if code not in (202,404,502,503,504,524):raise RuntimeError("Native result rejected")
        time.sleep(4)
    if result is None:raise RuntimeError("Native execution result unavailable; do not replay")
    updated=result.get("private_bundle")
    if updated:
        from cryptography.fernet import Fernet
        import io,zipfile
        with zipfile.ZipFile(io.BytesIO(Fernet(key.encode()).decrypt(updated.encode()))) as z:
            if not {"profile.json","applications.db"}.issubset(z.namelist()): raise RuntimeError("Incomplete native encrypted state")
        code,meta=request(REPO+"/contents/career-agent-private.enc?ref=main",token,github=True)
        if code!=200 or not same_blob(meta,original):
            # Preserve ciphertext in the private repository, not public logs.
            conflict=REPO+"/contents/state-conflicts/"+task+".enc"
            saved,_=request(conflict,token,{"message":"Preserve native encrypted conflict evidence","branch":"main","content":base64.b64encode(updated.encode()).decode()},github=True,method="PUT")
            if saved not in (200,201):
                rc,old=request(conflict+"?ref=main",token,github=True)
                if rc!=200 or not same_blob(old,updated.encode()):raise RuntimeError("Native conflict evidence persistence failed")
            raise RuntimeError("Private state changed; encrypted conflict retained")
        code,_=request(REPO+"/contents/career-agent-private.enc",token,{"message":"Persist verified native Naukri run","sha":meta["sha"],"branch":"main","content":base64.b64encode(updated.encode()).decode()},github=True,method="PUT")
        if code not in (200,201):raise RuntimeError("Native encrypted state not persisted")
    code,ack=call("finish",persisted=bool(updated))
    if code!=200 or ack.get("ok") is not True:raise RuntimeError("Native terminal acknowledgement unavailable")
    print("NATIVE_RESULT",result.get("status"),"stage",result.get("stage"),"reason",result.get("reason"),"discovered",result.get("discovered"),"pages",result.get("search_pages"),"inspected",result.get("inspected"),"eligible",result.get("eligible"),"attempted",result.get("attempted"),"confirmed",ack.get("applications_submitted"))
    return 0 if result.get("status") in ("COMPLETE","TIME_BUDGET") else 1
if __name__=="__main__":raise SystemExit(main())
