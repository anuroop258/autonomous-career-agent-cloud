import io, os, json, re, zipfile
from pathlib import Path
from urllib.parse import urlsplit, parse_qsl
from cryptography.fernet import Fernet
TASK='ac8e6bce-091c-482d-b999-20f534144d03'
EXPECTED='bceb284f-56bd-48a1-9c46-dec05d28dc18'
def classify(url):
    try:
        u=urlsplit(url)
        if url=='about:blank':return {'kind':'blank'}
        if u.scheme!='https':return {'kind':'non_https','scheme':u.scheme if u.scheme in ('chrome-error','chrome','http','about','data','blob') else 'other','chrome_error_page':u.scheme=='chrome-error' and u.hostname=='chromewebdata'}
        if u.hostname!='jobs.lever.co':return {'kind':'other_host'}
        parts=u.path.strip('/').split('/')
        return {'kind':'lever','expected_posting':len(parts)>=2 and parts[1].lower()==EXPECTED,
                'board_case':parts[0] if parts[0] in ('Wayground','wayground') else 'other',
                'route':'apply' if len(parts)==3 and parts[2]=='apply' else 'posting' if len(parts)==2 else 'other',
                'query_keys':[k if k in ('source','ref','referrer','lever-source','lever-origin','lever-via','jobId','job_id','requisitionId') or k.startswith('utm_') and re.fullmatch(r'utm_[a-z]{1,30}',k) else 'other' for k,v in parse_qsl(u.query)],
                'fragment_present':bool(u.fragment)}
    except Exception:return {'kind':'invalid'}
def main():
    key=Fernet(os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'].encode())
    root=Path('private-data')
    for p in (root/'state-conflicts'/(TASK+'.enc'),root/'career-agent-private.enc'):
        if not p.is_file():continue
        with zipfile.ZipFile(io.BytesIO(key.decrypt(p.read_bytes()))) as z:
            n='cloud_private/diagnostics/'+TASK+'.enc'
            if n not in z.namelist():continue
            raw=key.decrypt(z.read(n)).decode('utf-8','replace')
            out={'scope_failure':'initial_requisition_mismatch' in raw,'checkpoints':sum(x.startswith('cloud_private/checkpoints/'+TASK+'/') for x in z.namelist()),'navigation':[]}
            for label,pat in [('final_tab',r'APPLICATION TAB LEFT OPEN:\s*(\S+)'),('opened_new_tab',r'Apply opened a new tab; continuing there:\s*(\S+)'),('active_tab',r'Continuing on the tab the agent filled:\s*(\S+)')]:
                for match in re.findall(pat,raw):out['navigation'].append({'stage':label,**classify(match)})
            out['known_posting_mentions']=sum(EXPECTED in x for x in raw.splitlines())
            out['navigation_errors']=sorted(set(re.findall(r'\b(?:net::)?ERR_[A-Z0-9_]{3,60}\b',raw)))[:15]
            out['navigation_timeout']=bool(re.search(r'Page.goto: Timeout|Navigation timeout|Timeout.*exceeded',raw,re.I))
            out['goto_markers']={x:raw.count(x) for x in ('Page.goto','net::','navigation failed','Navigation failed','about:blank','chrome-error://chromewebdata/','ERR_HTTP_RESPONSE_CODE_FAILURE','ERR_ABORTED','ERR_NAME_NOT_RESOLVED') if x in raw}
            if 'COMPANY SITE RESULT' in raw:
                try:
                    obj,_=json.JSONDecoder().raw_decode(raw.split('COMPANY SITE RESULT',1)[1].lstrip('=\r\n '))
                    out['fields_filled']=obj.get('fields_filled') if type(obj.get('fields_filled')) is int else None
                    out['resume_uploaded']=obj.get('resume_uploaded') is True
                    if isinstance(obj.get('url'),str):out['navigation'].append({'stage':'result_url',**classify(obj['url'])})
                except Exception:pass
            print('WAYGROUND_SCOPE_EVIDENCE',json.dumps(out,sort_keys=True));return 0
    print('WAYGROUND_SCOPE_EVIDENCE_UNAVAILABLE');return 1
if __name__=='__main__':raise SystemExit(main())
