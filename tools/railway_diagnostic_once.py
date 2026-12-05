"""Read-only real-bundle preflight. No external employer requests or applications."""
import contextlib,io,json,os,sys,tempfile,zipfile,hashlib,shutil
from pathlib import Path,PurePosixPath
from cryptography.fernet import Fernet
private=Path('private-data').resolve()
sys.path.insert(0,str(private/'runner'))
from cloud_preflight import preflight,digest
from runtime import restore,snapshot
import private_bundle
key=os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY']
bundle=private/'career-agent-private.enc'
original=bundle.read_bytes()
engine=private/'runner'/'engine-source.zip'
assert hashlib.sha256(engine.read_bytes()).hexdigest()=='8eeafe605e8ed0698dd3a0cc2f68b3f653e896ac24509490410391343516034b'
with tempfile.TemporaryDirectory(prefix='career-real-preflight-') as tmp:
 root=Path(tmp)/'engine';root.mkdir(mode=0o700)
 with zipfile.ZipFile(engine) as z:
  for i in z.infolist():
   p=PurePosixPath(i.filename)
   if p.is_absolute() or '..' in p.parts or '\\' in i.filename:raise ValueError('unsafe archive')
  z.extractall(root)
 restore(original.decode('ascii'),key,root)
 shutil.copyfile(private/'runner'/'role_config.json',root/'role_config.json')
 before={p.relative_to(root).as_posix():digest(p) for p in private_bundle.collect_files(root)}
 result=preflight(root)
 after={p.relative_to(root).as_posix():digest(p) for p in private_bundle.collect_files(root)}
 assert all(after[k]==v for k,v in before.items()),'Original private data changed'
 assert set(after)-set(before)==({'resume/resume.pdf'} if result['status']=='canonical_alias_created' else set())
 assert result['byte_exact'] and result['pages_verified']
 assert bundle.read_bytes()==original
 # Snapshot + restore exercise new canonical path and existing recovery evidence.
 with tempfile.TemporaryDirectory(prefix='career-roundtrip-') as out:
  target=Path(out);restore(snapshot(root,key),key,target)
  assert {p.relative_to(target).as_posix():digest(p) for p in private_bundle.collect_files(target)}==after
 # Fault-inject persistent OSError using actual restored bundle and prove recovery.
 from unittest.mock import patch
 import durable_snapshot as ds
 with patch.object(ds,'snapshot',side_effect=ds.SnapshotError('member_read','sqlite_sidecar',5)):
  recovery,error=ds.capture(root,key,original.decode('ascii'),'fixture-snapshot',b'fixture diagnostic','ATS_REVIEW_READY')
 assert error.errno==5
 with tempfile.TemporaryDirectory(prefix='career-recovery-') as out:
  target=Path(out);restore(recovery,key,target)
  for name,h in before.items():assert digest(target/name)==h
  proof=Fernet(key.encode()).decrypt((target/'cloud_private'/'diagnostics'/'fixture-snapshot.enc').read_bytes())
  assert proof==b'fixture diagnostic'
  meta=json.loads(Fernet(key.encode()).decrypt((target/'cloud_private'/'diagnostics'/'fixture-snapshot-snapshot.enc').read_bytes()))
  assert meta['snapshot_status']=='INCOMPLETE_BASELINE_PRESERVED' and meta['original_outcome']=='ATS_REVIEW_READY' and meta['errno']==5
  print('REAL_BUNDLE_FAILURE_RECOVERY',json.dumps({'baseline_files_preserved':len(before),'diagnostic_verified':True,'exact_errno_retained':True,'original_outcome_retained':True,'application_replayed':False,'original_ciphertext_unchanged':bundle.read_bytes()==original}))
 import fitz
 with fitz.open(root/'resume'/'resume.pdf') as doc:pages=len(doc)
 print('REAL_PRIVATE_PREFLIGHT',json.dumps({'master':result,'page_count':pages,'previous_files_preserved':len(before),'roundtrip_exact':True,'master_latex_present':(root/'resume'/'master_resume.tex').is_file(),'profile_exists':(root/'profile.json').is_file(),'diagnostic_retained':(root/'cloud_private'/'diagnostics'/'4e96f6dd-65e5-48fc-854e-386efebc50ca.enc').is_file(),'original_encrypted_bundle_unchanged':True,'applications_submitted':0},sort_keys=True))

 # Separate synthetic test: actual Chromium, no employer network or personal form data.
 import asyncio,subprocess,time,socket
 from playwright.async_api import async_playwright
 sys.path.insert(0,str(root))
 from tools.event_preview_worker import cdp_available
 from human_intervention import inspect_checkpoint,make_resume_claim
 from src.application.common.cloud_checkpoint import Checkpoint
 async def browser_test():
  from urllib.parse import urlsplit
  with tempfile.TemporaryDirectory(prefix='career-browser-fixture-') as name:
   work=Path(name); (work/'resume').mkdir()
   resume=work/'resume'/'fixture.pdf'
   doc=fitz.open();doc.new_page();doc.save(resume);doc.close()
   os.environ['CAREER_CHECKPOINT_KEY']=Fernet.generate_key().decode()
   task='fixture-task';lease='fixture-lease'
   url='https://jobs.ashbyhq.com/fixture/11111111-2222-4333-8444-555555555555'
   wrong='https://jobs.ashbyhq.com/fixture/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
   claim={'task_id':task,'lease':lease,'payload':json.dumps({'profile_platform':'naukri','target_url':url})}
   cp=work/'cloud_private'/'checkpoints'/task/(lease+'.enc')
   with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
   async with async_playwright() as p:
    process=subprocess.Popen([p.chromium.executable_path,'--headless=new','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-address=127.0.0.1','--remote-debugging-port='+str(port),'--user-data-dir='+str(work/'chrome'),'about:blank'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
     stop=time.monotonic()+15
     while not cdp_available(port):
      if process.poll() is not None or time.monotonic()>stop:raise RuntimeError('synthetic Chromium startup')
      await asyncio.sleep(.2)
     browser=await p.chromium.connect_over_cdp('http://127.0.0.1:'+str(port))
     context=browser.contexts[0];page=context.pages[0]
     await context.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html',body='<html><title>Local fixture</title><input id="verification"></html>'))
     await page.goto(url)
     checkpoint=Checkpoint(cp,task,port,'naukri',url)
     await checkpoint.capture(context,page,'CAPTCHA_REQUIRED',resume=resume)
     path,data,row=inspect_checkpoint(work,claim,{'jobs.ashbyhq.com'})
     assert row['url']==url
     copy=make_resume_claim(work,claim,{'jobs.ashbyhq.com'})
     assert copy['resume_url']==url and copy['resume_lease']!=lease
     assert cp.read_bytes()==cp.with_name(copy['resume_lease']+'.enc').read_bytes()
     await page.goto(wrong)
     try:make_resume_claim(work,claim,{'jobs.ashbyhq.com'})
     except ValueError:pass
     else:raise AssertionError('wrong vacancy accepted')
     await page.goto(url);await page.close()
     try:inspect_checkpoint(work,claim,{'jobs.ashbyhq.com'})
     except RuntimeError:pass
     else:raise AssertionError('closed tab accepted')
     print('REAL_CHROMIUM_CHECKPOINT_FIXTURE',json.dumps({'same_tab_verified':True,'checkpoint_copy_exact':True,'different_vacancy_rejected':True,'closed_tab_rejected':True,'employer_network_used':False,'applications_submitted':0}))
    finally:
     process.terminate()
     try:process.wait(timeout=5)
     except subprocess.TimeoutExpired:process.kill();process.wait()
 asyncio.run(browser_test())
