"""Read only private archive inventory, not names, contents, paths or credentials."""
import io,os,json,zipfile,collections
from pathlib import PurePosixPath,PureWindowsPath,Path
from cryptography.fernet import Fernet
key=Fernet(os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'].encode())
with zipfile.ZipFile(io.BytesIO(key.decrypt(Path('private-data/career-agent-private.enc').read_bytes()))) as z:
 names=[n for n in z.namelist() if not n.endswith('/')]
 pdfs=[n for n in names if n.lower().endswith('.pdf') and n.split('/')[0] in ('resume','resume_versions')]
 def ref(p):
  if not isinstance(p,str) or not p.strip():return {'configured':False}
  p=p.replace('\\','/')
  basename=p.rsplit('/',1)[-1].casefold()
  matches=[n for n in pdfs if n.rsplit('/',1)[-1].casefold()==basename]
  return {'configured':True,'windows_absolute':PureWindowsPath(p).is_absolute(),'archive_exact':p in names,'basename_matches':len(matches),'matches_in_resume':sum(n.startswith('resume/') for n in matches),'valid_pdf_matches':sum(z.read(n).startswith(b'%PDF-') for n in matches)}
 result={'canonical_master_present':'resume/resume.pdf' in names,'resume_pdf_count':len(pdfs),'pdfs_in_resume':sum(n.startswith('resume/') for n in pdfs),'pdfs_in_versions':sum(n.startswith('resume_versions/') for n in pdfs),'valid_pdfs':sum(z.read(n).startswith(b'%PDF-') for n in pdfs),'profiles':{}}
 for n in names:
  if n=='profile.json' or (n.startswith('platforms/') and n.endswith('/profile.json')):
   d=json.loads(z.read(n))
   doc=d.get('documents') or {}
   v=doc.get('resume') if isinstance(doc,dict) else None
   if isinstance(v,dict):v=v.get('path')
   result['profiles']['root' if n=='profile.json' else n.split('/')[1]]={'resume_path':ref(d.get('resume_path')),'documents_resume':ref(v),'profile_keys_present':bool(d)}
 print('PRIVATE_RESUME_INVENTORY',json.dumps(result,sort_keys=True))
