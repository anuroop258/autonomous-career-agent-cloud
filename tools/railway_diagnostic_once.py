"""Read only one encrypted diagnostic; never emit raw paths, answers, logs or credentials."""
import io,os,re,json,zipfile
from pathlib import Path
from cryptography.fernet import Fernet
key=Fernet(os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'].encode())
task='4e96f6dd-65e5-48fc-854e-386efebc50ca'
with zipfile.ZipFile(io.BytesIO(key.decrypt(Path('private-data/career-agent-private.enc').read_bytes()))) as z:
 name='cloud_private/diagnostics/'+task+'.enc'
 assert name in z.namelist(),'Encrypted diagnostic missing'
 raw=key.decrypt(z.read(name)).decode('utf-8','replace')
 lines=raw.splitlines()
 exceptions=[]
 for i,line in enumerate(lines):
  if not re.match(r'^\s*(?:[A-Za-z_][A-Za-z_0-9]*\.)*[A-Za-z_][A-Za-z_0-9]*(?:Error|Exception):',line):continue
  typ=line.strip().split(':',1)[0]
  loc=[]
  for l in lines[max(0,i-24):i]:
   m=re.search(r'File "([^"]+)", line (\d+), in ([A-Za-z_<>][A-Za-z_0-9<>]*)',l)
   if m:
    # Only code module basenames, no full paths or profile content.
    basename=m.group(1).replace('\\','/').rsplit('/',1)[-1]
    if re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]*\.py',basename):loc.append({'module':basename,'line':int(m.group(2)),'function':m.group(3)})
  detail={'type':typ,'frames':loc[-8:]}
  if 'FileNotFoundError' in typ:
   m=re.search(r"\[Errno (\d+)\]",line)
   if m:detail['errno']=int(m.group(1))
   m=re.search(r"\[Errno \d+\][^:]*:\s*['\"]([^'\"]+)['\"]",line)
   if m:
    value=m.group(1).replace('\\','/')
    # Only explicitly known filenames or executable names, never arbitrary personal paths.
    known={'profile.json','applications.db','role_config.json','main.py','ollama','chromium','chrome','google-chrome','python','python3','pdftotext','libreoffice','soffice','tesseract','xdg-open','cmd.exe','powershell.exe','node','npm','npx','config.json','resume.pdf','requirements.txt','ms-playwright','playwright','/dev/null'}
    basename=value.rsplit('/',1)[-1]
    detail['known_missing_item']=basename if basename in known else 'unclassified'
    detail['path_kind']='windows' if re.match(r'^[A-Za-z]:/',value) else 'absolute' if value.startswith('/') else 'relative'
    detail['resume_related']='resume' in value.lower()
  exceptions.append(detail)
 print('SANITIZED_DIAGNOSTIC',json.dumps({'task_id':task,'length':len(raw),'result_marker_count':raw.count('COMPANY SITE RESULT'),'exceptions':exceptions[-8:]},sort_keys=True))
