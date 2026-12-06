"""Cloud-only per-vacancy tab ownership; local/manual Chrome behavior is unchanged."""
from __future__ import annotations
import asyncio,base64,hashlib,json,os,re,time
from pathlib import Path
from urllib.parse import urlsplit

PORTALS={'naukri','indeed'}
# Existing adapters explicitly return applied only after their native confirmation checks.
SAFE_SKIP={'naukri':{'already_applied','low_match','experience_mismatch','mailto_skipped','untrusted_external_job_url','application_target_reached'},
           'indeed':{'already_applied','invalid_job_url','low_match','external_skipped','match_found_no_direct_apply'}}
class HeadlessReviewRequired(RuntimeError):
    """Terminate the entire cloud lane rather than advancing an unresolved job."""

def enabled():
    return (os.getenv('GITHUB_ACTIONS')=='true' and os.getenv('CAREER_AGENT_CLOUD_RUN')=='1'
            and os.getenv('CAREER_AGENT_HEADLESS_CLEANUP')=='1'
            and os.getenv('JOB_AGENT_PLATFORM') in PORTALS)

def safe_url(value):
    try:
        u=urlsplit(value)
        return (u.scheme+'://'+u.hostname+u.path)[:1500] if u.scheme in ('https','http') and u.hostname else 'about:blank'
    except Exception:return 'unavailable'

def stored_outcome(connection,url,status):
    try:
        row=connection.execute('SELECT status FROM applications WHERE job_url=?',(url,)).fetchone()
        return row is not None and row[0]==status
    except Exception:return False

async def save_review(pages,portal,url,status):
    """Bounded encrypted evidence, never public screenshot artifacts or raw logs."""
    from cryptography.fernet import Fernet
    key=os.getenv('CAREER_AGENT_PRIVATE_BUNDLE_KEY','')
    task=os.getenv('CAREER_AGENT_TASK_ID','')
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',task):raise ValueError('Invalid task identity')
    cipher=Fernet(key.encode('ascii'))
    tabs=[]
    for page in pages[:6]:
        if page.is_closed():continue
        row={'url':safe_url(page.url),'jpeg':None}
        try:
            image=await asyncio.wait_for(page.screenshot(type='jpeg',quality=35,timeout=1500),timeout=2)
            if len(image)<=180000:row['jpeg']=base64.b64encode(image).decode('ascii')
        except Exception:pass
        tabs.append(row)
    root=Path(__file__).resolve().parents[3]
    directory=root/'cloud_private'/'diagnostics'
    directory.mkdir(parents=True,exist_ok=True)
    digest=hashlib.sha256(url.encode()).hexdigest()[:24]
    dest=directory/('headless-'+task+'-'+digest+'.enc')
    packet={'schema':1,'portal':portal,'job_url':safe_url(url),'outcome':status,'captured_at':int(time.time()),'tabs':tabs}
    with dest.open('xb') as f:f.write(cipher.encrypt(json.dumps(packet,separators=(',',':')).encode()))
    dest.chmod(0o600)

async def run_owned_job(agent,context,url,portal,*,timeout=120,evidence=save_review):
    """Only close newly created pages after confirmed/persisted outcomes or safe skips.

    Any uncertain result stops the lane; the cloud browser is not a manual UI.
    Never close the search controller or an existing page.
    """
    if portal not in PORTALS:raise ValueError('unsupported portal')
    before=set(context.pages)
    try:
        outcome=await asyncio.wait_for(agent.process_job(context,url),timeout=timeout)
    except asyncio.CancelledError:
        raise
    except asyncio.TimeoutError:
        outcome='job_timeout'
    except Exception:
        outcome='job_error'
    owned=[p for p in context.pages if p not in before and not p.is_closed()]
    safe=(outcome=='applied' or outcome in SAFE_SKIP[portal]) if isinstance(outcome,str) else False
    if safe and not stored_outcome(agent.con,url,outcome):
        outcome='history_not_persisted';safe=False
    if safe:
        for p in owned:
            try:await asyncio.wait_for(p.close(),timeout=3)
            except Exception:
                outcome='owned_tab_cleanup_failed';safe=False;break
        if safe and not any(p not in before and not p.is_closed() for p in context.pages):
            print('HEADLESS_JOB_COMPLETE: '+outcome+'; owned tabs closed',flush=True)
            return outcome
        outcome='owned_tab_cleanup_failed'
    reason=outcome if isinstance(outcome,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,80}',outcome) else 'unknown_outcome'
    try:
        await evidence([p for p in context.pages if p not in before and not p.is_closed()],portal,url,reason)
        print('HEADLESS_REVIEW_REQUIRED: '+reason+'; encrypted evidence saved',flush=True)
    except Exception:
        print('HEADLESS_REVIEW_REQUIRED: '+reason+'; evidence unavailable',flush=True)
    raise HeadlessReviewRequired(reason)
