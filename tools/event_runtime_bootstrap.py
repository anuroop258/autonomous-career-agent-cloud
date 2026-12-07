"""Secure one-off bootstrap using existing private state; no plaintext artifacts."""
from __future__ import annotations
import argparse,base64,contextlib,io,json,os,shutil,sys,tempfile,time,urllib.request,urllib.error,zipfile
from datetime import datetime,timezone
from pathlib import Path,PurePosixPath
sys.path.insert(0,str(Path(__file__).resolve().parent))
import private_bundle
from vacancy_ranking import choose_candidate, employment_allowed, publication_index, published_time, board_registry, scan_boards

ORIGIN='https://autonomous-career-agent-cloud.pages.dev'

# Reporting only: no authorization, retry, dispatch or persistence decisions.
RUN_NOTES={}
def application_summary(notes):
 import re
 def label(v):
  return v if isinstance(v,str) and re.fullmatch(r'[A-Z][A-Z0-9_]{0,79}',v) else 'NOT_RECORDED'
 status=label(notes.get('status'));outcome=label(notes.get('outcome'))
 persisted=notes.get('persisted') is True
 ack=notes.get('dispatch_finished') is True
 count=notes.get('applications_submitted')
 confirmed=(type(count) is int and count==1 and notes.get('submission_confirmed') is True and status=='SUBMITTED' and outcome=='SUBMITTED')
 submission='Confirmed by controller' if confirmed else 'No submission reported' if type(count) is int and count==0 else 'Unverified'
 task=notes.get('task_id')
 task=task if isinstance(task,str) and re.fullmatch(r'[a-f0-9-]{36}',task) else 'Not recorded'
 return '\n'.join((
  '## Application execution report','',
  '| Check | Result |','|---|---|',
  f'| Application task | `{task}` |',
  f'| State | `{status}` |',
  f'| Outcome | `{outcome}` |',
  '| Submission enabled | '+('Yes' if notes.get('applications_enabled') is True else 'No' if notes.get('applications_enabled') is False else 'Not recorded')+' |',
  f'| Submission | {submission} |',
  '| Encrypted state persisted | '+('Yes' if persisted else 'Not confirmed')+' |',
  '| Dispatch completion acknowledged | '+('Yes' if ack else 'Not confirmed')+' |','',
  'A green workflow alone does not establish that an application was submitted.',
  'Review the owner dashboard for the saved application, intervention or reconciliation status.',''))
def write_application_summary():
 path=os.environ.get('GITHUB_STEP_SUMMARY')
 if not path:return
 try:
  with open(path,'a',encoding='utf-8') as out:out.write(application_summary(RUN_NOTES))
 except Exception:
  print('APPLICATION_SUMMARY_UNAVAILABLE')

class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*a,**k): return None
opener=urllib.request.build_opener(NoRedirect())

def apply_engine_patch(private_dir,root):
 # Preserve the pinned archive; use the same reviewed compatibility patch as
 # the provider Docker build. Never use a shell or expose patch output.
 patch=private_dir/'runner'/'engine-compatibility.patch'
 if not patch.exists():return False  # compatible with the previous private release
 if patch.is_symlink() or not patch.is_file() or patch.stat().st_size>16384:
  raise ValueError('invalid engine compatibility patch')
 import subprocess
 subprocess.run(['patch','--batch','--fuzz=0','--directory',str(root),'-p1','-i',str(patch.resolve())],check=True,capture_output=True,timeout=15)
 # The external integration patch targets the reviewed engine after both
 # existing patches. Apply exactly that chain when the new patch is supplied;
 # absence preserves compatibility with the previous private checkpoint.
 external=private_dir/'runner'/'engine-external.patch'
 if external.exists():
  for extra in (private_dir/'runner'/'authorized-submission.patch',external):
   if extra.is_symlink() or not extra.is_file() or extra.stat().st_size>131072:
    raise ValueError('invalid incremental engine patch')
   subprocess.run(['patch','--batch','--fuzz=0','--directory',str(root),'-p1','-i',str(extra.resolve())],check=True,capture_output=True,timeout=15)
 return True

def posting_identity(url,identity):
 # The pinned V7 parser predates Ashby's documented applyUrl suffix. Normalize
 # only this hosted alias, then keep using its strict provider/board/job parser.
 from urllib.parse import urlsplit,urlunsplit
 if not isinstance(url,str) or len(url)>2048:return None
 try:
  u=urlsplit(url)
  if u.scheme!='https' or u.username or u.password or u.port or u.query or u.fragment:return None
  path=u.path.rstrip('/')
  if u.hostname=='jobs.ashbyhq.com' and path.endswith('/application'):
   url=urlunsplit((u.scheme,u.netloc,path[:-len('/application')],'',''))
  return identity(url)
 except (ValueError,TypeError):return None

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

def selection_blocked(row,exclusions,identity):
 # Automatic selection must not repeatedly choose a previously recorded task.
 # Explicit owner URL requests retain the controller's existing reconciliation rules.
 aliases={posting_identity(row.get(k),identity) for k in ('job_url','target_url')}-{None}
 for old in exclusions:
  if row.get('job_key')==old.get('job_key'):return True
  previous={posting_identity(old.get(k),identity) for k in ('job_url','target_url')}-{None}
  if aliases & previous:return True
  # Ashby UUIDs remain fenced even if an employer board alias changed.
  if any(a[0]==b[0]=='ashby' and a[2]==b[2] for a in aliases for b in previous):return True
 return False

def safe_rejection(result):
 # Only fixed controller diagnostics, never arbitrary remote response data.
 known={
 'Native and fill-only lanes must not overlap','Continuous dispatch is active or requires reconciliation',
 'Legacy native lane is active; nothing launched','Uncertain execution requires reconciliation; no provider invoked',
 'Shared history unavailable; no provider invoked','No accepted workspace request',
 'Visible execution requires a verified candidate','Candidate does not match owner-selected URL',
 'Workspace no longer available','Visible workspace already reserved','Workspace preflight unavailable',
 'Drain existing event work before a one-off candidate','Existing task requires reconciliation; no duplicate or uncertain retry',
 'Verified candidate was rejected by the original gateway','Provider acknowledgement unavailable; do not retry automatically',
 'Provider did not acknowledge a completed task; do not retry automatically'
 }
 detail=result.get('detail')
 return detail if isinstance(detail,str) and detail in known else 'Unclassified controller rejection'

class ManualTargetRejected(RuntimeError):
 def __init__(self,status):
  self.status=status
  super().__init__(status)

def verified_candidate(row):
 stamp=datetime.now(timezone.utc).isoformat()
 candidate={k:row[k] for k in ('source','job_key','title','company','job_url','target_url')}
 # The existing dry-run gateway requires eligible/verified true. For the owner
 # exact-URL path eligibility here means authorized for filling, not JD matching.
 candidate.update(schema_version=1,event_id='manual-verified-'+row['job_key'],profile_platform='naukri',first_seen_at=stamp,verified_at=stamp,eligible=True,verified=True)
 return candidate

def exact_manual_candidate(row,wanted,identity,prior,root,excluded):
 # Match both official URLs. Never select another vacancy on the same board.
 if posting_identity(row.get('job_url'),identity)!=wanted or posting_identity(row.get('target_url'),identity)!=wanted:return None
 if row['company'].strip().casefold() in {x.strip().casefold() for x in excluded}:raise ManualTargetRejected('manual_target_excluded')
 candidate=verified_candidate(row)
 if prior(root,candidate):raise ManualTargetRejected('manual_already_applied')
 return candidate

def select_candidate(private_dir,bundle,key,visible=False,job_url=None,exclusions=()):
 from cryptography.fernet import Fernet
 with tempfile.TemporaryDirectory(prefix='career-verified-role-') as tmp:
  root=Path(tmp)
  with zipfile.ZipFile(private_dir/'runner'/'engine-source.zip') as archive:
   for info in archive.infolist():
    path=PurePosixPath(info.filename)
    if path.is_absolute() or '..' in path.parts or '\\' in info.filename:raise ValueError('unsafe source')
   archive.extractall(root)
  apply_engine_patch(private_dir,root)
  with contextlib.redirect_stdout(io.StringIO()):private_bundle.decrypt(private_dir/'career-agent-private.enc',root,key.encode())
  shutil.copyfile(Path(__file__).resolve().parents[1]/'role_config.json',root/'role_config.json')
  sys.path.insert(0,str(root))
  from jd_matcher import JDMatcher
  from tools.official_job_discovery import endpoint,fetch_json,parse
  from tools.application_history_guard import prior_application
  from tools.discovery_inputs import identity
  wanted=posting_identity(job_url,identity) if job_url else None
  if job_url and wanted is None:raise ManualTargetRejected('unsupported_job_url')
  cfg=json.loads((private_dir/'runner'/'event_registry.json').read_text())
  boards=list(board_registry(cfg,visible))
  if wanted and not any((b['provider'],b['board'])==wanted[:2] for b in boards):raise ManualTargetRejected('unregistered_board')
  if wanted and not visible:raise ManualTargetRejected('unsupported_job_url')
  matcher=None if wanted else JDMatcher(root)
  import re
  stats=dict(boards_ok=0,boards_failed=0,listings=0,location_pass=0,matcher_pass=0,full_time_pass=0,prior_application=0,prior_event_task=0)
  candidates=[]
  stats.update(eligible_candidates=0,eligible_companies=0,paid_internships=0)
  scanned=scan_boards(boards,endpoint,fetch_json) if visible and not wanted else ((b,None,None) for b in boards)
  for b,prefetched,fetch_error in scanned:
   if wanted and (b['provider'],b['board'])!=wanted[:2]:continue
   try:
    if fetch_error:raise RuntimeError(fetch_error)
    raw=prefetched if visible and not wanted else fetch_json(endpoint(b['provider'],b['board']))
    rows=parse(b['provider'],b['board'],b['company'],raw,set(b['approved_hosts']))
    metadata=publication_index(b['provider'],raw,lambda url:posting_identity(url,identity))
   except Exception:stats['boards_failed']+=1;continue
   stats['boards_ok']+=1;stats['listings']+=len(rows)
   for row in rows:
    if wanted:
     candidate=exact_manual_candidate(row,wanted,identity,prior_application,root,cfg['policy']['excluded_companies'])
     if candidate:
      stats['eligible_candidates']=1;stats['eligible_companies']=1;stats['owner_exact_fill']=1
      return candidate,stats
     continue
    # Use authoritative history for automatic selection; no hardcoded vacancy bans.
    if visible and selection_blocked(row,exclusions,identity):stats['prior_event_task']+=1;continue
    if not any(re.search(r'(?<!\w)'+re.escape(loc.casefold())+r'(?!\w)',row['location'].casefold()) for loc in cfg['policy']['locations']):continue
    if row['company'].casefold() in {x.casefold() for x in cfg['policy']['excluded_companies']}:continue
    stats['location_pass']+=1
    result=matcher.match(row['title'],row['description'])
    if result.get('eligible') is not True or result.get('experience_ok') is not True or result.get('score',0)<55:continue
    stats['matcher_pass']+=1
    # Explicit one-off manual-role verification, not continuous freshness evidence.
    # Use only clearly full-time postings; never relax the continuous feed policy.
    employment=re.sub(r'[^a-z]','',str(row.get('employment_type') or '').lower())
    meta=metadata.get(posting_identity(row['job_url'],identity),{})
    if visible:
     kind=employment_allowed(row,meta,allow_paid_internships=True)
     if not kind:continue
    else:
     if employment!='fulltime' or re.search(r'\b(?:intern|internship|volunteer)\b',row['title'],re.I) or re.search(r'\b(?:unpaid|no stipend|unremunerated)\b',row['description'],re.I):continue
     kind='full_time'
    stats['paid_internships' if kind=='paid_internship' else 'full_time_pass']+=1
    candidate=verified_candidate(row)
    if prior_application(root,candidate):stats['prior_application']+=1;continue
    if wanted or not visible:return candidate,stats
    candidates.append((candidate,float(result['score']),published_time(row,meta)))
   if not visible or wanted:time.sleep(.5)
  if wanted and not stats['boards_failed']:raise ManualTargetRejected('manual_target_not_listed')
  stats['eligible_candidates']=len(candidates)
  stats['eligible_companies']=len({c[0]['company'].casefold() for c in candidates})
  return choose_candidate(candidates,exclusions),stats

def visible_result(workspace_id,status,required=False):
 if not workspace_id:return
 try:
  code,_=api(ORIGIN+'/api/worker/visible-fill-status','POST',{'workspace_id':workspace_id,'status':status},token=os.environ['CLOUD_CONTROL_API_KEY'],control=True)
  print('VISIBLE_WORKFLOW_RESULT',status,code)
  if required and code!=200:raise RuntimeError('Visible result not acknowledged')
 except Exception:
  print('VISIBLE_WORKFLOW_RESULT_UNAVAILABLE')
  if required:raise

def git_blob_sha(data):
 import hashlib
 return hashlib.sha1(b'blob '+str(len(data)).encode('ascii')+b'\0'+data).hexdigest()

def state_matches_metadata(meta,original):
 # GitHub Contents API omits inline content for files over 1 MB.
 # Verify the Git blob SHA and byte length; PUT retains the same SHA CAS.
 return isinstance(meta,dict) and meta.get('type')=='file' and meta.get('size')==len(original) and meta.get('sha')==git_blob_sha(original)

def preserve_state_conflict(repo,token,result,updated):
 import re
 task=result.get('task_id')
 if not isinstance(task,str) or not re.fullmatch(r'[a-f0-9-]{36}',task):raise RuntimeError('State conflict identity invalid')
 url=repo+'/contents/state-conflicts/'+task+'.enc'
 encoded=base64.b64encode(updated.encode('ascii')).decode('ascii')
 code,_=api(url,'PUT',{'message':'Preserve encrypted fill-only state for manual conflict reconciliation','branch':'main','content':encoded},token=token)
 if code not in (200,201):
  code,existing=api(url+'?ref=main',token=token)
  if code!=200 or not state_matches_metadata(existing,updated.encode('ascii')):
   raise RuntimeError('Encrypted conflict evidence persistence unconfirmed; do not rerun task')
 print('NEWER_STATE_PRESERVED_CONFLICT_COPY',code)

HUMAN_REQUIRED_OUTCOMES=frozenset(('CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK','QUESTION_UNRESOLVED'))
# Exact terminal state/outcome combinations from event_delivery_preview.js.
# Intentionally exclude TIMEOUT, FAILED, ambiguous navigation, uncertain
# submission and any unrecognized outcomes. Those need reconciliation.
REVIEW_OUTCOMES=frozenset(('ATS_REVIEW_READY','ATS_REVIEW_REQUIRED','MANUAL_DISCLOSURES','RECOVERY_TAB_LOST'))
KNOWN_NON_SUBMIT_FAILURES=frozenset(('CDP_UNAVAILABLE','FORM_ERROR','QUESTION_UNRESOLVED','FORM_NOT_READY','RESUME_TAILORING_REQUIRED','RESUME_REQUIRED','RESUME_UPLOAD_FAILED','RESUME_UPLOAD_UNVERIFIED','VALIDATION_ERROR','APPLY_BUTTON_NOT_FOUND','JOB_EXPIRED','ATS_PREVIEW_DISABLED','ATS_SUBMISSION_DISABLED','ATS_SCOPE_UNRESOLVED'))

def can_release_review_task(result,updated):
 # Release only after the caller has verified and persisted encrypted state.
 # Never treat incomplete persistence, an uncertain outcome or a nonzero
 # submission count as a per-vacancy failure. Never retry the same vacancy.
 if type(result.get('applications_submitted')) is not int or result['applications_submitted']!=0 or not updated:return False
 if result.get('capture_warnings') and any(str(w).startswith('SNAPSHOT_INCOMPLETE') for w in result['capture_warnings']):return False
 status,outcome=result.get('status'),result.get('outcome')
 if status=='ACTION_REQUIRED':return outcome in HUMAN_REQUIRED_OUTCOMES|REVIEW_OUTCOMES
 if status=='DRY_RUN_READY':return outcome=='READY_TO_SUBMIT'
 if status=='BLOCKED':return outcome in KNOWN_NON_SUBMIT_FAILURES
 if status=='CANCELLED':return outcome=='CANCELLED'
 return False

def run(private_dir,workspace_id=None,dispatch_id=None,job_url=None):
 if job_url and (not workspace_id or dispatch_id):raise ValueError('Exact URL requires owner workspace')
 key=os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY']
 control=os.environ['CLOUD_CONTROL_API_KEY']
 need_selection=bool(workspace_id and not job_url)
 code,ready=api(ORIGIN+'/api/worker/event-runtime'+('?selection=1' if need_selection else ''),token=control,control=True)
 exclusions=ready.pop('selection_exclusions',None)
 print('BOUNDED_RUNTIME_PREFLIGHT',code,json.dumps(ready,sort_keys=True))
 if need_selection and code==200 and (not isinstance(exclusions,list) or len(exclusions)>10000 or any(not isinstance(x,dict) or not isinstance(x.get('job_key'),str) for x in exclusions)):
  print('SELECTION_HISTORY_UNAVAILABLE_NO_EXECUTION');raise RuntimeError('Authoritative selection history missing')
 exclusions=exclusions or []
 if code!=200 or ready.get('ready') is not True:raise RuntimeError('Runtime not ready; no execution sent')
 bundle_path=private_dir/'career-agent-private.enc';original=bundle_path.read_bytes()
 if ready.get('claimed_tasks',0):raise RuntimeError('Existing claimed task requires reconciliation; no retry')
 candidate=None
 if dispatch_id and not ready.get('queued_tasks',0):
  RUN_NOTES.update(status='IDLE',outcome='NO_READY_VACANCY',applications_submitted=0)
  print('CONTINUOUS_QUEUE_EMPTY_NO_MANUAL_FALLBACK');return 0
 if ready.get('queued_tasks',0):
  if workspace_id:raise RuntimeError('Visible workspace cannot consume an existing queue')
  print('DRAIN_EXISTING_QUEUED_TASK_NO_NEW_ENQUEUE')
 else:
  try:
   with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):candidate,stats=select_candidate(private_dir,original,key,bool(workspace_id),job_url,exclusions)
  except ManualTargetRejected as exc:
   print('MANUAL_TARGET_REJECTED',exc.status);visible_result(workspace_id,exc.status,required=bool(workspace_id));return 0
  print('OFFICIAL_ROLE_FILTER_COUNTS',json.dumps(stats,sort_keys=True))
 if not candidate and not ready.get('queued_tasks',0):
  status='manual_source_unavailable' if stats.get('boards_failed',0) else 'manual_target_not_eligible' if job_url else 'no_eligible_vacancy'
  print('NO_INDEPENDENTLY_VERIFIED_ELIGIBLE_ACTIVE_TARGET',status);visible_result(workspace_id,status,required=bool(workspace_id));return 0 if workspace_id else 2
 if candidate:print('MANUAL_VERIFIED_VACANCY',json.dumps({k:candidate[k] for k in ('title','company','job_url')},sort_keys=True))
 # Do not repeat a start request when its acknowledgement is lost.
 try:
  code,result=api(ORIGIN+'/api/worker/event-runtime','POST',{'operation':'fill_only','confirm_fill_only':True,'private_bundle':original.decode('ascii'),'bundle_key':key,'candidate':candidate,**({'workspace_id':workspace_id} if workspace_id else {}),**({'dispatch_id':dispatch_id,'workflow_run_id':os.environ['GITHUB_RUN_ID']} if dispatch_id else {})},token=control,control=True)
 except (OSError,TimeoutError):
  if not dispatch_id:raise
  code,result=502,{}
 if dispatch_id and (code==202 or code in (502,503,504,524)):
  from urllib.parse import urlencode
  poll_url=ORIGIN+'/api/worker/event-runtime?'+urlencode({'dispatch_id':dispatch_id,'workflow_run_id':os.environ['GITHUB_RUN_ID']})
  deadline=time.monotonic()+230
  while time.monotonic()<deadline:
   time.sleep(3)
   try:code,result=api(poll_url,token=control,control=True)
   except (OSError,TimeoutError):continue
   if code==200:break
   if code not in (202,502,503,504,524):break

 # Never print the encrypted packet, decryption key, session state or raw responses.
 print('BOUNDED_FILL_RESULT',code,json.dumps({k:result.get(k) for k in ('status','outcome','task_id','applications_enabled','elapsed_seconds','sampled_process_tree_rss_mb','capture_warnings','engine_error_types','upstream_status','upstream_edge_fallback','upstream_failure_class','worker_error_type','worker_stage','worker_http_status','verification_diagnostic')},sort_keys=True))
 if code==200:
  RUN_NOTES.update({k:result.get(k) for k in ('status','outcome','task_id','applications_enabled','applications_submitted','submission_confirmed')})
 else:
  RUN_NOTES.update(status='UNKNOWN_OUTCOME',outcome='CONTROLLER_ACK_UNVERIFIED')
 if code!=200:
  print('BOUNDED_CONTROLLER_REJECTION',code,safe_rejection(result))
  raise RuntimeError('Acknowledgement uncertain; do not retry execution')
 updated=result.get('private_bundle')
 if updated:
  from verify_private_state import verify
  with tempfile.TemporaryDirectory(prefix='career-state-check-') as tmp:
   encrypted=Path(tmp)/'updated.enc';encrypted.write_text(updated,encoding='ascii')
   import importlib.util,verify_private_state
   spec=importlib.util.spec_from_file_location('deployed_private_bundle',private_dir/'runner'/'private_bundle.py')
   module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);verify_private_state.private_bundle=module
   with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):verify(encrypted,key.encode('ascii'))
  # Contents SHA and branch commit are both optimistic guards against stale writes.
  token=os.environ['CAREER_AGENT_DATA_TOKEN']
  repo='https://api.github.com/repos/anuroop258/autonomous-career-agent-private-data'
  code,meta=api(repo+'/contents/career-agent-private.enc?ref=main',token=token)
  if code!=200:raise RuntimeError('Cannot reconcile current encrypted state')
  if not state_matches_metadata(meta,original):
   preserve_state_conflict(repo,token,result,updated)
   if workspace_id and result.get('applications_submitted')==0 and result.get('status')!='UNKNOWN_OUTCOME':
    visible_result(workspace_id,'state_conflict',required=True);return 0
   raise RuntimeError('Newer encrypted state exists; no overwrite')
  code,saved=api(repo+'/contents/career-agent-private.enc','PUT',{'message':'Persist bounded fill-only state after verified execution','sha':meta['sha'],'branch':'main','content':base64.b64encode(updated.encode('ascii')).decode('ascii')},token=token)
  if code in (409,422):
   preserve_state_conflict(repo,token,result,updated)
   if workspace_id and result.get('applications_submitted')==0 and result.get('status')!='UNKNOWN_OUTCOME':
    visible_result(workspace_id,'state_conflict',required=True);return 0
   raise RuntimeError('Encrypted state CAS conflict; no overwrite')
  if code not in (200,201):raise RuntimeError('Encrypted state persistence unconfirmed; do not rerun task')
  RUN_NOTES['persisted']=True
  print('ENCRYPTED_STATE_PERSISTED',saved.get('commit',{}).get('sha'))
 if bundle_path.read_bytes()!=original:raise RuntimeError('Local baseline changed unexpectedly')
 submitted=(result.get('applications_submitted')==1 and result.get('submission_confirmed') is True and result.get('outcome')=='SUBMITTED' and result.get('status')=='SUBMITTED' and bool(updated))
 if result.get('status')=='UNKNOWN_OUTCOME' or (result.get('applications_submitted')!=0 and not submitted):
  visible_result(workspace_id,'action_required',required=bool(workspace_id))
  raise RuntimeError('Provider outcome uncertain; reconciliation required')
 visible_result(workspace_id,'review_ready' if result.get('outcome') in ('READY_TO_SUBMIT','ATS_REVIEW_READY') and updated else 'persistence_incomplete' if result.get('outcome')=='STATE_PERSISTENCE_INCOMPLETE' or not updated else 'action_required',required=bool(workspace_id))
 if dispatch_id:
  if submitted:return 0 # confirmed receipt AND persisted encrypted state
  if result.get('applications_submitted')!=0 or result.get('status')=='UNKNOWN_OUTCOME':raise RuntimeError('Continuous execution outcome uncertain')
  # A known prelaunch stop did not modify private state; every browser outcome requires persisted state.
  if result.get('outcome')=='SOURCE_UNAVAILABLE' and result.get('status') in ('QUEUED','BLOCKED') and not updated:return 0
  if result.get('outcome') in ('ALREADY_APPLIED','JOB_REVERIFICATION_FAILED','STALE_VERIFICATION') or result.get('status')=='IDLE':return 0
  if can_release_review_task(result,updated):
   print('KNOWN_APPLICATION_OUTCOME_PERSISTED_CONTINUE',result['outcome']);return 0
  raise RuntimeError('Continuous execution requires review or persistence reconciliation')
 return 0 if result.get('outcome') in ('READY_TO_SUBMIT','ATS_REVIEW_READY') else 3

def dispatch_result(dispatch_id,action,result=None):
 import re
 if not re.fullmatch(r'[a-f0-9-]{36}',dispatch_id or '') or not re.fullmatch(r'[0-9]{1,24}',os.environ.get('GITHUB_RUN_ID','')):raise ValueError('invalid dispatch identity')
 payload={'action':action,'dispatch_id':dispatch_id,'workflow_run_id':os.environ['GITHUB_RUN_ID']}
 if result:payload['result']=result
 code,body=api(ORIGIN+'/api/worker/continuous-dispatch','POST',payload,token=os.environ['CLOUD_CONTROL_API_KEY'],control=True)
 if code!=200 or body.get('ok') is not True:raise RuntimeError('Dispatch acknowledgement unavailable')
 if action=='finish' and result=='finished':RUN_NOTES['dispatch_finished']=True

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--private-dir',type=Path,required=True);g=p.add_mutually_exclusive_group();g.add_argument('--workspace-id');g.add_argument('--dispatch-id');p.add_argument('--job-url');args=p.parse_args()
 args.job_url=args.job_url or None
 if args.job_url and not args.workspace_id:p.error('--job-url requires --workspace-id')
 started=False
 try:
  if args.dispatch_id:dispatch_result(args.dispatch_id,'start');started=True
  code=run(args.private_dir.resolve(),args.workspace_id,args.dispatch_id,args.job_url)
  if args.dispatch_id:dispatch_result(args.dispatch_id,'finish','finished' if code==0 else 'blocked')
  raise SystemExit(code)
 except Exception as e:
  print('BOUNDED_EXECUTION_STOPPED',type(e).__name__);visible_result(args.workspace_id,'workflow_failed')
  if started:
   try:dispatch_result(args.dispatch_id,'finish','blocked')
   except Exception:print('DISPATCH_RECONCILIATION_REQUIRED')
  raise SystemExit(1)
 finally:
  if args.dispatch_id:write_application_summary()
