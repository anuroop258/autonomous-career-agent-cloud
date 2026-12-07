import io,os,json,re,zipfile
from pathlib import Path
from cryptography.fernet import Fernet
TASK='ec119fa4-0a2d-45f3-a3ad-555f975e23ad'
EXPECTED='993a3ed3-3014-432f-b0f4-28d300d58d9a'
# No raw values, answers, URLs, profile or exception text.
def category(x):
    s=str(x).lower()
    return [k for k,p in [('work_authorization',r'authoriz|sponsor|visa'),('compensation',r'salary|ctc|compensation|stipend'),('availability',r'notice|join|start date|availab'),('location',r'locat|relocat|city|bangalore|bengaluru'),('education',r'graduat|college|degree|university|cgpa|gpa'),('experience',r'experience|years|internship'),('skills',r'python|java|skill|programming|language'),('links',r'linkedin|github|portfolio|website|url'),('motivation',r'why|interest|motivat'),('contact',r'email|phone|name'),('resume',r'resume|attachment|upload'),('consent',r'consent|agree|privacy'),('validation',r'validat|required|invalid'),('model',r'gemini|ollama|llm|quota|429')] if re.search(p,s)]
def main():
    key=Fernet(os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'].encode());root=Path('private-data')
    for p in (root/'state-conflicts'/(TASK+'.enc'),root/'career-agent-private.enc'):
        if not p.is_file():continue
        with zipfile.ZipFile(io.BytesIO(key.decrypt(p.read_bytes()))) as z:
            n='cloud_private/diagnostics/'+TASK+'.enc'
            if n not in z.namelist():continue
            raw=key.decrypt(z.read(n)).decode('utf-8','replace')
            out={'checkpoints':sum(x.startswith('cloud_private/checkpoints/'+TASK+'/') for x in z.namelist()),'expected_posting_mentions':raw.count(EXPECTED),'markers':{x:raw.count(x) for x in ['QUESTION_UNRESOLVED','RESUME USED','validation_errors_visible','GEMINI','Gemini','gemini','429','403','LLM','unresolved','UNKNOWN','unknown','AI FORM','COMPANY SITE RESULT','resume_uploaded','fields_filled','required','Required','fallback','FALLBACK'] if x in raw}}
            out['navigation_errors']=sorted(set(re.findall(r'\b(?:net::)?ERR_[A-Z0-9_]{3,60}\b',raw)))[:15]
            # Compare only the public employer's exact question labels and fixed log markers.
            labels={'current_company':r'current company|\borg-input\b','current_ctc':r'current ctc','expected_ctc':r'expected ctc','notice_period':r'notice period','office_arrangement':r'5 day work from office|HSR Layout|comfortable for you','location':r'current location','linkedin_url':r'linkedin url'}
            out['public_label_mentions']={k:len(re.findall(p,raw,re.I)) for k,p in labels.items()}
            out['public_label_failure_markers']={k:[marker for marker in ('unresolved','unknown','rejected','invalid','missing','failed','no answer','not filled','skip','required','audit','confidence') if any(re.search(p,line,re.I) and marker in line.lower() for line in raw.splitlines())] for k,p in labels.items()}
            out['ledger_artifacts']=[{'kind':'database' if re.search(r'\.(?:db|sqlite|sqlite3)
            for m in re.finditer(r'COMPANY SITE RESULT',raw):
                try:
                    obj,_=json.JSONDecoder().raw_decode(raw[m.end():].lstrip('=\r\n '))
                    out['result_keys']=sorted(k for k in obj if k in {'status','fields_filled','resume_uploaded','unresolved_questions','validation_errors_visible','steps','filled','url','ats','unresolved','manual_questions','submission_confirmed'})
                    for k in ('fields_filled','filled','steps'):
                        if type(obj.get(k)) is int:out[k]=obj[k]
                    for k in ('resume_uploaded','validation_errors_visible','submission_confirmed'):
                        if k in obj:out[k]=obj[k] is True
                    for k in ('unresolved_questions','unresolved','manual_questions'):
                        v=obj.get(k)
                        if isinstance(v,list):
                            out[k+'_count']=len(v)
                            for q in v[:30]:
                                if isinstance(q,dict):
                                    q=' '.join(str(q.get(k,'')) for k in ('question','label','reason','type','text','field'))
                                out['question_categories'].append(category(q) or ['other'])
                except Exception:pass
            out['diagnostic_categories']=[{'categories':category(line),'markers':[m for m in ('unresolved','unknown','validation','required','fallback','gemini','quota','429','error','failed') if m in line.lower()]} for line in raw.splitlines() if re.search(r'unresolved|unknown question|validation|quota|429|gemini.*(?:error|fail)',line,re.I) and category(line)][:40]
            print('HEVO_EVIDENCE',json.dumps(out,sort_keys=True));return 0
    print('HEVO_EVIDENCE_UNAVAILABLE');return 1
if __name__=='__main__':raise SystemExit(main())
,x,re.I) else 'json','answer_ledger_named':'answer_ledger' in x.lower()} for x in z.namelist() if 'answer_ledger' in x.lower() or re.search(r'\.(?:db|sqlite|sqlite3)
            for m in re.finditer(r'COMPANY SITE RESULT',raw):
                try:
                    obj,_=json.JSONDecoder().raw_decode(raw[m.end():].lstrip('=\r\n '))
                    out['result_keys']=sorted(k for k in obj if k in {'status','fields_filled','resume_uploaded','unresolved_questions','validation_errors_visible','steps','filled','url','ats','unresolved','manual_questions','submission_confirmed'})
                    for k in ('fields_filled','filled','steps'):
                        if type(obj.get(k)) is int:out[k]=obj[k]
                    for k in ('resume_uploaded','validation_errors_visible','submission_confirmed'):
                        if k in obj:out[k]=obj[k] is True
                    for k in ('unresolved_questions','unresolved','manual_questions'):
                        v=obj.get(k)
                        if isinstance(v,list):
                            out[k+'_count']=len(v)
                            for q in v[:30]:
                                if isinstance(q,dict):
                                    q=' '.join(str(q.get(k,'')) for k in ('question','label','reason','type','text','field'))
                                out['question_categories'].append(category(q) or ['other'])
                except Exception:pass
            out['diagnostic_categories']=[{'categories':category(line),'markers':[m for m in ('unresolved','unknown','validation','required','fallback','gemini','quota','429','error','failed') if m in line.lower()]} for line in raw.splitlines() if re.search(r'unresolved|unknown question|validation|quota|429|gemini.*(?:error|fail)',line,re.I) and category(line)][:40]
            print('HEVO_EVIDENCE',json.dumps(out,sort_keys=True));return 0
    print('HEVO_EVIDENCE_UNAVAILABLE');return 1
if __name__=='__main__':raise SystemExit(main())
,x,re.I)][:20]
            out['question_categories']=[]
            for m in re.finditer(r'COMPANY SITE RESULT',raw):
                try:
                    obj,_=json.JSONDecoder().raw_decode(raw[m.end():].lstrip('=\r\n '))
                    out['result_keys']=sorted(k for k in obj if k in {'status','fields_filled','resume_uploaded','unresolved_questions','validation_errors_visible','steps','filled','url','ats','unresolved','manual_questions','submission_confirmed'})
                    for k in ('fields_filled','filled','steps'):
                        if type(obj.get(k)) is int:out[k]=obj[k]
                    for k in ('resume_uploaded','validation_errors_visible','submission_confirmed'):
                        if k in obj:out[k]=obj[k] is True
                    for k in ('unresolved_questions','unresolved','manual_questions'):
                        v=obj.get(k)
                        if isinstance(v,list):
                            out[k+'_count']=len(v)
                            for q in v[:30]:
                                if isinstance(q,dict):
                                    q=' '.join(str(q.get(k,'')) for k in ('question','label','reason','type','text','field'))
                                out['question_categories'].append(category(q) or ['other'])
                except Exception:pass
            out['diagnostic_categories']=[{'categories':category(line),'markers':[m for m in ('unresolved','unknown','validation','required','fallback','gemini','quota','429','error','failed') if m in line.lower()]} for line in raw.splitlines() if re.search(r'unresolved|unknown question|validation|quota|429|gemini.*(?:error|fail)',line,re.I) and category(line)][:40]
            print('HEVO_EVIDENCE',json.dumps(out,sort_keys=True));return 0
    print('HEVO_EVIDENCE_UNAVAILABLE');return 1
if __name__=='__main__':raise SystemExit(main())
