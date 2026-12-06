import io,os,json,re,zipfile
from pathlib import Path
from cryptography.fernet import Fernet
TASK='7a1099d7-32b8-4ff8-bd8e-a5aadce01ed0'
def main():
    key=Fernet(os.environ['CAREER_AGENT_PRIVATE_BUNDLE_KEY'].encode())
    p=Path('private-data/state-conflicts')/(TASK+'.enc')
    if not p.is_file():
        print('EVIDENCE_UNAVAILABLE');return 1
    with zipfile.ZipFile(io.BytesIO(key.decrypt(p.read_bytes()))) as z:
        prefix='cloud_private/diagnostics/'+TASK
        diag=[n for n in z.namelist() if n.startswith(prefix) and n.endswith('.enc')]
        cp=[n for n in z.namelist() if n.startswith('cloud_private/checkpoints/'+TASK+'/') and n.endswith('.enc')]
        out={'diagnostics':len(diag),'checkpoints':len(cp),'checkpoint_metadata':[]}
        for n in cp:
            try:
                obj=json.loads(key.decrypt(z.read(n)))
                out['checkpoint_metadata'].append({'target_id_present':bool(obj.get('target_id')),'resume_present':bool(obj.get('resume')),'mode_dry_run':obj.get('mode')=='dry_run','identity_matches':obj.get('task_id')==TASK,'keys':sorted(k for k in obj if k in {'task_id','port','browser_instance','target_id','original_url','resume','stage','platform','mode','job_title','fields_filled'})})
            except Exception:out['checkpoint_metadata'].append({'decode_failed':True})
        for n in diag:
            raw=key.decrypt(z.read(n)).decode('utf-8','replace')
            if n.endswith('-snapshot.enc'):continue
            markers=['COMPANY SITE RESULT','RESUME TAILORING','Traceback (most recent call last)','usage:','unrecognized arguments','ModuleNotFoundError','ImportError','Error:','ERROR','Exception','CAPTCHA','READY_FOR_REVIEW','APPLIED','SUBMISSION_UNCERTAIN','QUESTION_UNRESOLVED','RESUME_TAILORING_REQUIRED','FORM_NOT_READY','NO_CDP','Connection refused','No child output captured','No module named','Timed out','TargetClosedError','browser is closed','page has been closed','429','401','403','GEMINI','gemini','pdflatex','LaTeX','KeyboardInterrupt']
            out.update(output_chars=len(raw),marker_counts={m:raw.count(m) for m in markers if m in raw},error_classes=sorted(set(re.findall(r'\b([A-Za-z_][A-Za-z0-9_]*(?:Error|Exception))\b',raw)))[:30])
            # Safe categories only; never print error strings, paths, URLs or answers.
            out['tailoring_abort']=('RESUME TAILORING FAILED and --require-tailored is set' in raw)
            out['latex_missing_packages']=sorted(set(re.findall(r"File [`']([A-Za-z0-9_.-]{1,80}\.(?:sty|cls|fd|tfm|def|map))[\x27\x60] not found",raw)))[:20]
            out['latex_error_kinds']=[label for label,pat in [('unicode',r'Unicode character|inputenc Error'),('undefined_control_sequence',r'Undefined control sequence'),('missing_math_delimiter',r'Missing \$ inserted'),('missing_file',r'File .* not found'),('font_unavailable',r'Font .* not loadable|font .* not found|mktexpk'),('emergency_stop',r'Emergency stop'),('fatal_error',r'Fatal error occurred'),('runaway_argument',r'Runaway argument'),('too_many_pages',r'one-page constraint failed'),('hyperlink_verification',r'hyperlink verification failed'),('package_error',r'Package [A-Za-z0-9_-]+ Error'),('pdf_output_missing',r'no PDF was produced')] if re.search(pat,raw,re.I)]
            out['traceback_locations']=[{'file':Path(f).name,'line':int(l),'function':fn} for f,l,fn in re.findall(r'File "([^"]+)", line (\d+), in ([A-Za-z_][A-Za-z0-9_<>]*)',raw) if re.fullmatch(r'[A-Za-z0-9_.-]{1,80}',Path(f).name)][:20]
            if raw.count('COMPANY SITE RESULT')==1:
                try:
                    obj,_=json.JSONDecoder().raw_decode(raw.split('COMPANY SITE RESULT',1)[1].lstrip('=\r\n '))
                    status=obj.get('status')
                    out['structured_status']=status if isinstance(status,str) and re.fullmatch(r'[A-Z_]{1,80}',status) else 'unrecognized'
                    out['ats']=bool(obj.get('ats'));out['fields_filled']=obj.get('fields_filled') if type(obj.get('fields_filled')) is int else None
                    out['resume_uploaded']=obj.get('resume_uploaded') is True
                    out['submission_confirmed']=obj.get('submission_confirmed') is True
                except Exception:out['structured_result_invalid']=True
        print('FAILURE_EVIDENCE',json.dumps(out,sort_keys=True))
    return 0
if __name__=='__main__':raise SystemExit(main())
