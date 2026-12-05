"""Secure one-off bootstrap using existing private state; no plaintext artifacts."""
from __future__ import annotations
import argparse,base64,contextlib,io,json,os,shutil,sys,tempfile,time,urllib.request,urllib.error,zipfile
from datetime import datetime,timezone
from pathlib import Path,PurePosixPath
sys.path.insert(0,str(Path(__file__).resolve().parent))
import private_bundle

ORIGIN='https://autonomous-career-agent-cloud.pages.dev'
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*a,**k): return None
opener=urllib.request.build_opener(NoRedirect())

def api(url,method='GET',data=None,token=None,control=False):
 headers={'User-Agent':'CareerAgent-bounded-fill','Accept':'application/json'}
 if token:headers['X-API-Key' if control else 'Authorization']=token if control else 'Bearer '+token
 if data is not None:headers['Content-Type']='application/json'
 req=urllib.request.Request(url,method=method,headers=headers,data=None if data is None else json.dumps(data).encode())
 try:
  with opener.open(req,timeout=200) as response:return response.status,json.loads(response.read(16_000_000))
 except urllib.error.HTTPError as e:
  try:return e.code,json.loads(e.read(16384))
  except Exception:return e.code,{}

def select_candidate(private_dir,bundle,key):
 from cryptography.fernet import Fernet
 with tempfile.TemporaryDirectory(prefix='career-verified-role-') as tmp:
  root=Path(tmp)
  with zipfile.ZipFile(private_dir/'runner'/'engine-source.zip') as archive:
   for info in archive.infolist():
    path=PurePosixPath(info.filename)
    if path.is_absolute() or '..' in path.parts or '\\' in info.filename:raise ValueError('unsafe source')
   archive.extractall(root)
  with contextlib.redirect_stdout(io.StringIO()):private_bundle.decrypt(private_dir/'career-agent-private.enc',root,key.encode())
  shutil.copyfile(Path(__file__).resolve().parents[1]/'role_config.json',root/'role_config.json')
  sys.path.insert(0,str(root))
  from jd_matcher import JDMatcher
  from tools.official_job_discovery import endpoint,fetch_json,parse
  from tools.application_history_guard import prior_application
  cfg=json.loads((private_dir/'runner'/'event_registry.json').read_text())
  matcher=JDMatcher(root)
  import re
  stats=dict(boards_ok=0,boards_failed=0,listings=0,location_pass=0,matcher_pass=0,full_time_pass=0,prior_application=0,quarantined=0)
  for b in cfg['boards']:
   try:rows=parse(b['provider'],b['board'],b['company'],fetch_json(endpoint(b['provider'],b['board'])),set(b['approved_hosts']))
   except Exception:stats['boards_failed']+=1;continue
   stats['boards_ok']+=1;stats['listings']+=len(rows)
   for row in rows:
    # Exclude both quarantined vacancies and the completed review-ready vacancy. Never retry.
    if any(posting in str(row.get(k,'')).lower() for posting in ('3763c791-a387-4078-9ca4-00cbfbf9b1a6','4994f7fc-b974-420f-9823-32d6c493f5c2','41af4efa-a550-484e-afde-a9f5f3807eca') for k in ('job_url','target_url','job_key')):stats['quarantined']+=1;continue
    if not any(re.search(r'(?<!\w)'+re.escape(loc.casefold())+r'(?!\w)',row['location'].casefold()) for loc in cfg['policy']['locations']):continue
    if row['company'].casefold() in {x.casefold() for x in cfg['policy']['excluded_companies']}:continue
    stats['location_pass']+=1
    result=matcher.match(row['title'],row['description'])
    if result.get('eligible') is not True or result.get('experience_ok') is not True or result.get('score',0)<55:continue
    stats['matcher_pass']+=1
    # Explicit one-off manual-role verification, not continuous freshness evidence.
    # Use only clearly full-time postings; never relax the continuous feed policy.
    employment=re.sub(r'[^a-z]','',str(row.get('employment_type') or '').lower())
    if employment!='fulltime' or re.search(r'\b(?:intern|internship|volunteer)\b',row['title'],re.I) or re.search(r'\b(?:unpaid|no stipend|unremunerated)\b',row['description'],re.I):continue
    stats['full_time_pass']+=1
    stamp=datetime.now(timezone.utc).isoformat()
    candidate={k:row[k] for k in ('source','job_key','title','company','job_url','target_url')}
    candidate.update(schema_version=1,event_id='manual-verified-'+row['job_key'],profile_platform='naukri',first_seen_at=stamp,verified_at=stamp,eligible=True,verified=True)
    if prior_application(root,candidate):stats['prior_application']+=1;continue
    return candidate,stats
   time.sleep(.5)
 return None,stats

def run(private_dir):
 key=os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY']
 control=os.environ['CLOUD_CONTROL_API_KEY']
 code,audit=api(ORIGIN+'/api/worker/event-runtime?audit=1',token=control,control=True)
 if code!=200 or audit.get('mode')!='read_only_reconciliation' or audit.get('applications_enabled') is not False:raise RuntimeError('Ledger unavailable; no execution sent')
 tasks=audit.get('tasks',[])
 if not all(any(t.get('task_id')==task_id and t.get('state')=='BLOCKED' and t.get('outcome')=='SUBMISSION_UNCERTAIN' for t in tasks) for task_id in ('249589b6-0213-4005-8ab6-0e2e3c748701','4e96f6dd-65e5-48fc-854e-386efebc50ca')):raise RuntimeError('Both quarantines not verified')
 if any(t.get('state') in ('CLAIMED','QUEUED','UNKNOWN_OUTCOME') for t in tasks):raise RuntimeError('Existing active or uncertain task; no execution sent')
 if not any(t.get('task_id')=='7b3cf197-e8ca-48dd-b5a3-299acc218d94' and t.get('state')=='ACTION_REQUIRED' and t.get('outcome')=='ATS_REVIEW_READY' for t in tasks):raise RuntimeError('Prior review-ready task not verified; no execution sent')
 print('ALL_PRIOR_ATTEMPTS_EXCLUDED')
 code,ready=api(ORIGIN+'/api/worker/event-runtime',token=control,control=True)
 print('BOUNDED_RUNTIME_PREFLIGHT',code,json.dumps(ready,sort_keys=True))
 if code!=200 or ready.get('ready') is not True:raise RuntimeError('Runtime not ready; no execution sent')
 bundle_path=private_dir/'career-agent-private.enc';original=bundle_path.read_bytes()
 if ready.get('claimed_tasks',0):raise RuntimeError('Existing claimed task requires reconciliation; no retry')
 candidate=None
 if ready.get('queued_tasks',0):
  raise RuntimeError('Unexpected existing queue; no execution sent')
 else:
  with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):candidate,stats=select_candidate(private_dir,original,key)
  print('OFFICIAL_ROLE_FILTER_COUNTS',json.dumps(stats,sort_keys=True))
 if not candidate and not ready.get('queued_tasks',0):
  print('NO_NEW_INDEPENDENTLY_VERIFIED_ELIGIBLE_ACTIVE_TARGET');return 0
 if candidate:print('MANUAL_VERIFIED_VACANCY',json.dumps({k:candidate[k] for k in ('title','company','job_url')},sort_keys=True))
 code,result=api(ORIGIN+'/api/worker/event-runtime','POST',{'operation':'fill_only','confirm_fill_only':True,'private_bundle':original.decode('ascii'),'bundle_key':key,'candidate':candidate},token=control,control=True)
 # Never print the encrypted packet, decryption key, session state or raw responses.
 print('BOUNDED_FILL_RESULT',code,json.dumps({k:result.get(k) for k in ('status','outcome','task_id','applications_enabled','elapsed_seconds','sampled_process_tree_rss_mb','capture_warnings','engine_error_types','upstream_status','upstream_edge_fallback','upstream_failure_class','worker_error_type','worker_stage','worker_http_status','resume_preflight','human_handoff')},sort_keys=True))
 if code!=200:raise RuntimeError('Acknowledgement uncertain; do not retry execution')
 updated=result.get('private_bundle')
 if updated:
  from verify_private_state import verify
  with tempfile.TemporaryDirectory(prefix='career-state-check-') as tmp:
   encrypted=Path(tmp)/'updated.enc';encrypted.write_text(updated,encoding='ascii')
   # Use the matching deployed private-bundle allowlist, including encrypted diagnostics/checkpoints.
   import importlib.util
   import verify_private_state
   spec=importlib.util.spec_from_file_location('deployed_private_bundle',private_dir/'runner'/'private_bundle.py')
   module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
   verify_private_state.private_bundle=module
   with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):verify(encrypted,key.encode('ascii'))
  # Contents SHA and branch commit are both optimistic guards against stale writes.
  token=os.environ['CAREER_AGENT_DATA_TOKEN']
  repo='https://api.github.com/repos/anuroop258/autonomous-career-agent-private-data'
  code,meta=api(repo+'/contents/career-agent-private.enc?ref=main',token=token)
  if code!=200:raise RuntimeError('Cannot reconcile current encrypted state')
  if base64.b64decode(meta['content'])!=original:
   task=str(result.get('task_id') or 'unknown')
   if not all(c.isalnum() or c=='-' for c in task):raise RuntimeError('State conflict identity invalid')
   conflict_code,_=api(repo+'/contents/state-conflicts/'+task+'.enc','PUT',{'message':'Preserve encrypted fill-only state for manual conflict reconciliation','branch':'main','content':base64.b64encode(updated.encode('ascii')).decode('ascii')},token=token)
   print('NEWER_STATE_PRESERVED_CONFLICT_COPY',conflict_code)
   raise RuntimeError('Newer encrypted state exists; no overwrite')
  code,saved=api(repo+'/contents/career-agent-private.enc','PUT',{'message':'Persist bounded fill-only state after verified execution','sha':meta['sha'],'branch':'main','content':base64.b64encode(updated.encode('ascii')).decode('ascii')},token=token)
  if code not in (200,201):raise RuntimeError('Encrypted state CAS rejected; do not rerun task')
  print('ENCRYPTED_STATE_PERSISTED',saved.get('commit',{}).get('sha'))
 if bundle_path.read_bytes()!=original:raise RuntimeError('Local baseline changed unexpectedly')
 return 0 if result.get('outcome') in ('READY_TO_SUBMIT','ATS_REVIEW_READY') else 3

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--private-dir',type=Path,required=True);args=p.parse_args()
 try:raise SystemExit(run(args.private_dir.resolve()))
 except Exception as e:print('BOUNDED_EXECUTION_STOPPED',type(e).__name__);raise SystemExit(1)
