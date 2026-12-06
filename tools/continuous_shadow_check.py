"""One bounded read-only pass using the exact V7 matcher and approved board registry.

No enqueue, browser, state mutation, model inference, portal login or application.
Counts only: do not publish private resume, job descriptions or task identifiers.
"""
from __future__ import annotations
import argparse,contextlib,hashlib,io,json,os,shutil,sys,tempfile,time,zipfile
from pathlib import Path,PurePosixPath
from datetime import datetime,timezone
from collections import Counter

ENGINE_SHA='8eeafe605e8ed0698dd3a0cc2f68b3f653e896ac24509490410391343516034b'
ORIGIN='https://autonomous-career-agent-cloud.pages.dev'

def main(private_dir):
    source=private_dir/'runner'/'engine-source.zip'
    if hashlib.sha256(source.read_bytes()).hexdigest()!=ENGINE_SHA:raise ValueError('engine hash mismatch')
    cfg=json.loads((private_dir/'runner'/'event_registry.json').read_text())
    if not 1<=len(cfg['boards'])<=200:raise ValueError('board cap')
    with tempfile.TemporaryDirectory(prefix='career-shadow-') as tmp:
        root=Path(tmp)
        with zipfile.ZipFile(source) as archive:
            for info in archive.infolist():
                path=PurePosixPath(info.filename)
                if path.is_absolute() or '..' in path.parts or '\\' in info.filename:raise ValueError('unsafe source')
            archive.extractall(root)
        from event_runtime_bootstrap import apply_engine_patch
        apply_engine_patch(private_dir,root)
        sys.path.insert(0,str(root))
        sys.path.insert(0,str(private_dir/'runner'))
        from discovery_service import restore_matcher
        from jd_matcher import JDMatcher
        from tools.official_job_discovery import parse,endpoint,fetch_json,Inbox
        from tools.event_feed_bridge import candidate_event
        from tools.application_history_guard import prior_application
        from event_runtime_bootstrap import api
        with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
            restore_matcher((private_dir/'career-agent-private.enc').read_bytes(),os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'],root)
            shutil.copyfile(private_dir/'runner'/'role_config.json',root/'role_config.json')
            matcher=JDMatcher(root)
        stats=Counter();reject=Counter();active_reject=Counter();board_stats=[]
        inbox=Inbox(str(root/'shadow.sqlite'))
        try:
            for board in cfg['boards']:
                stats['boards_attempted']+=1
                status={'provider':board['provider'],'board':board['board']}
                try:
                    rows=parse(board['provider'],board['board'],board['company'],fetch_json(endpoint(board['provider'],board['board'])),set(board['approved_hosts']))
                    now=datetime.now(timezone.utc)
                    inbox.record(board['provider']+':'+board['board'],rows,now)
                    stats['boards_ok']+=1;stats['listings']+=len(rows)
                    status.update(status='ok',listings=len(rows))
                    for row in rows:
                        stats['publication_timestamp_present']+=bool(row.get('published_at'))
                        with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
                            event,reason=candidate_event(row,now.isoformat(),matcher,cfg['policy'],now)
                        if event:stats['shadow_policy_matches']+=1
                        else:reject[reason]+=1
                        if cfg['policy'].get('verified_active_fallback') is True:
                            with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
                                active_event,active_reason=candidate_event(row,now.isoformat(),matcher,cfg['policy'],now,active_listing=True)
                            if active_event:
                                stats['active_policy_matches']+=1
                                stats['active_matches_with_publication' if row.get('published_at') else 'active_matches_without_publication']+=1
                            else:active_reject[active_reason]+=1
                except Exception as exc:
                    stats['boards_failed']+=1
                    status.update(status='failed',error_type=type(exc).__name__,http_status=getattr(exc,'code',None))
                board_stats.append(status)
                time.sleep(1)
            stats['baseline_new_candidates']=len(inbox.pending())
        finally:inbox.db.close()
        print('LIVE_DISCOVERY_SHADOW',json.dumps({'counts':stats,'policy_rejections':reject,'active_policy_rejections':active_reject,'boards':board_stats,'baseline_only':True,'enqueued':0,'applications_submitted':0,'browser_launched':False},sort_keys=True))
        # Production audit is read-only; no /execute request and no provider actor.
        try:
            code,audit=api(ORIGIN+'/api/worker/event-runtime?audit=1',token=os.environ['CLOUD_CONTROL_API_KEY'],control=True)
            code2,ready=api(ORIGIN+'/api/worker/event-runtime',token=os.environ['CLOUD_CONTROL_API_KEY'],control=True)
            print('PRODUCTION_READ_ONLY',json.dumps({'audit_http':code,'audit_mode':audit.get('mode'),'counts':audit.get('counts'),'apify_budget':audit.get('apify_budget'),'readiness_http':code2,'ready':ready.get('ready'),'mode':ready.get('mode'),'queued_tasks':ready.get('queued_tasks'),'claimed_tasks':ready.get('claimed_tasks'),'applications_enabled':ready.get('applications_enabled'),'stage':ready.get('stage')},sort_keys=True))
        except Exception as exc:
            print('PRODUCTION_READ_ONLY_UNAVAILABLE',type(exc).__name__)
        return 0 if stats['boards_ok'] else 2

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--private-dir',required=True,type=Path);a=p.parse_args()
    try:raise SystemExit(main(a.private_dir.resolve()))
    except Exception as e:print('SHADOW_BLOCKED',type(e).__name__);raise SystemExit(1)
