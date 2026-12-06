"""Manual vacancy ranking only; no I/O beyond fixed registry and caller-provided feeds."""
from datetime import datetime, timezone
import math,json,re
from pathlib import Path
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from html import unescape
AI_ROLE=re.compile(r'\b(?:gen\s*ai|generative ai|ai|ml|machine learning|llm|rag|agentic|artificial intelligence)\b',re.I)
UNPAID=re.compile(r'\b(?:unpaid|no stipend|no compensation|not paid|not (?:a |an )?paid internship|without (?:a |any )?(?:stipend|pay|compensation)|stipend not (?:provided|offered|available)|unremunerated|volunteer|commission[- ]only)\b',re.I)
PAID=re.compile(r'\b(?:paid internship|paid intern(?:ship)?)\b',re.I)
INTERN=re.compile(r'\b(?:intern|internship|internships)\b',re.I)
def board_registry(cfg,visible):
    boards=list(cfg['boards'])
    if visible:boards.extend(json.loads(Path(__file__).with_name('manual_extra_boards.json').read_text(encoding='utf-8')))
    seen=set()
    for b in boards:
        key=(b['provider'],b['board'])
        if key not in seen:
            seen.add(key);yield b
def scan_boards(boards,endpoint,fetch,*,workers=4):
    boards=list(boards)
    if not boards:return []
    if type(workers) is not int or not 1<=workers<=4:raise ValueError('invalid concurrency limit')
    def one(b):
        try:return b,fetch(endpoint(b['provider'],b['board'])),None
        except Exception as e:return b,None,type(e).__name__
    with ThreadPoolExecutor(max_workers=workers) as pool:return list(pool.map(one,boards))
def publication_index(provider,raw,identity):
    rows=raw if isinstance(raw,list) else raw.get('jobs',[]) if isinstance(raw,dict) else []
    index={}
    for row in rows:
        if not isinstance(row,dict):continue
        url=row.get({'greenhouse':'absolute_url','lever':'hostedUrl','ashby':'jobUrl'}.get(provider,''))
        if not isinstance(url,str):continue
        try:ident=identity(url)
        except (ValueError,TypeError):continue
        if ident is None:continue
        data=dict(row);data['_provider']=provider;index[ident]=data
    return index
def published_time(row,meta):
    raw=meta.get({'ashby':'publishedAt','lever':'createdAt','greenhouse':'first_published'}.get(meta.get('_provider'),''))
    if raw is None:raw=row.get('published_at')
    try:
        if isinstance(raw,(int,float)) and not isinstance(raw,bool):
            value=float(raw);value=value/1000 if value>1e11 else value
        elif isinstance(raw,str):
            dt=datetime.fromisoformat(raw.replace('Z','+00:00'))
            if dt.tzinfo is None:return None
            value=dt.timestamp()
        else:return None
        return value if math.isfinite(value) and 946684800<=value<=datetime.now(timezone.utc).timestamp() else None
    except (ValueError,OverflowError,OSError):return None
def employment_allowed(row,meta,allow_paid_internships=False):
    title=str(row.get('title') or '')
    description=re.sub(r'<[^>]*>',' ',unescape(str(row.get('description') or '')))
    kind=re.sub(r'[^a-z]','',str(row.get('employment_type') or '').lower())
    text=title+' '+description
    if not description.strip() or UNPAID.search(text):return None
    if INTERN.search(title) or kind in {'intern','internship','internships'}:
        if not allow_paid_internships:return None
        if PAID.search(text):return 'paid_internship'
        for match in re.finditer(r'\bstipend(?:\s+(?:of|range))?\s*[:–-]?\s*(?:₹|INR|Rs\.?)?\s*([\d,]+)',text,re.I):
            amount=match.group(1).replace(',','')
            if amount.isdigit() and int(amount)>0:return 'paid_internship'
        salary=meta.get('salaryRange')
        if isinstance(salary,dict) and isinstance(salary.get('min'),(int,float)) and not isinstance(salary['min'],bool) and salary['min']>0 and salary.get('currency') and salary.get('interval'):return 'paid_internship'
        return None
    return 'full_time' if kind=='fulltime' else None

def entry_level_allowed(row):
    """Additional conservative automatic-selection gate; no inferred professional experience."""
    title=str(row.get('title') or '').strip()
    if not title:return False
    if re.search(r'\b(?:senior|sr\.?|staff|principal|lead|manager|architect|director|head|vp|vice president)\b',title,re.I):return False
    if re.search(r'\b(?:sde|swe|engineer|developer|analyst|scientist|specialist)\s*[-–:]?\s*(?:ii|iii|iv|v|2|3|4|5)\b',title,re.I):return False
    text=re.sub(r'<[^>]*>',' ',unescape(str(row.get('description') or '')))
    text=re.sub(r'\s+',' ',text).casefold()
    # A range beginning at zero is eligible; mandatory positive minimums are not.
    number=r'(?:[0-9]+(?:\.[0-9]+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten)'
    duration=rf'(?<![\w.\-–])({number})(?:\s*(?:-|–|—|to)\s*{number})?\s*\+?\s*(?:years?|yrs?)\b'
    words={'zero':0,'one':1,'two':2,'three':3,'four':4,'five':5,'six':6,'seven':7,'eight':8,'nine':9,'ten':10}
    for m in re.finditer(duration,text):
        v=words.get(m.group(1))
        if v is None:v=float(m.group(1))
        if v<=0:continue
        before=text[max(0,m.start()-80):m.start()]
        after=text[m.end():m.end()+90]
        if re.match(r'\s*(?:of\s+)?(?:(?:relevant|professional|commercial|industry|work|hands.on|prior|practical|software development|engineering|technical)\s+){0,3}experience\b',after) or re.search(r'\bexperience\s*(?:(?:of|required|minimum|at least|in the range of)\s*)?[:=]?\s*
    if not candidates:return None
    recent=[str(x.get('company') or '').strip().casefold() for x in history if x.get('company')][:5]
    counts=Counter(recent)
    def key(item):
        row,score,published=item;company=row['company'].strip().casefold()
        return (not bool(AI_ROLE.search(row['title'])),company==recent[0] if recent else False,counts[company],published is None,-(published or 0),-score,row['job_key'])
    return min(candidates,key=key)[0]
,before) or re.search(r'\b(?:minimum(?: of)?|at least|required|must have)\s*
    if not candidates:return None
    recent=[str(x.get('company') or '').strip().casefold() for x in history if x.get('company')][:5]
    counts=Counter(recent)
    def key(item):
        row,score,published=item;company=row['company'].strip().casefold()
        return (not bool(AI_ROLE.search(row['title'])),company==recent[0] if recent else False,counts[company],published is None,-(published or 0),-score,row['job_key'])
    return min(candidates,key=key)[0]
,before):
            return False
    return True

def choose_candidate(candidates,history):
    if not candidates:return None
    recent=[str(x.get('company') or '').strip().casefold() for x in history if x.get('company')][:5]
    counts=Counter(recent)
    def key(item):
        row,score,published=item;company=row['company'].strip().casefold()
        return (not bool(AI_ROLE.search(row['title'])),company==recent[0] if recent else False,counts[company],published is None,-(published or 0),-score,row['job_key'])
    return min(candidates,key=key)[0]
