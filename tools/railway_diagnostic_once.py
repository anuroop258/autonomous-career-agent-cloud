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
 import fitz
 with fitz.open(root/'resume'/'resume.pdf') as doc:pages=len(doc)
 print('REAL_PRIVATE_PREFLIGHT',json.dumps({'master':result,'page_count':pages,'previous_files_preserved':len(before),'roundtrip_exact':True,'master_latex_present':(root/'resume'/'master_resume.tex').is_file(),'profile_exists':(root/'profile.json').is_file(),'diagnostic_retained':(root/'cloud_private'/'diagnostics'/'4e96f6dd-65e5-48fc-854e-386efebc50ca.enc').is_file(),'original_encrypted_bundle_unchanged':True,'applications_submitted':0},sort_keys=True))
