"""Exercise the compatibility boundary with the pinned V7 identity behavior."""
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import posting_identity,apply_engine_patch

def pinned_identity(url):
    u=urlsplit(url);p=u.path.strip('/').split('/')
    if u.hostname not in ('jobs.ashbyhq.com','jobs.lever.co'):return None
    if len(p)!=2 and not (len(p)==3 and p[2]=='apply'):return None
    if not re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',p[1]):return None
    return ('ashby' if u.hostname=='jobs.ashbyhq.com' else 'lever',p[0],p[1])

BASE='https://jobs.ashbyhq.com/aiprise/41af4efa-a550-484e-afde-a9f5f3807eca'

def test_official_apply_url_and_owner_url_match_pinned_engine():
    assert pinned_identity(BASE+'/application') is None
    assert posting_identity(BASE+'/application',pinned_identity)==pinned_identity(BASE)
    assert posting_identity(BASE+'/application/',pinned_identity)==pinned_identity(BASE)

def test_alias_does_not_change_quarantined_identity_or_board():
    assert posting_identity(BASE+'/application',pinned_identity)[2]=='41af4efa-a550-484e-afde-a9f5f3807eca'
    assert posting_identity(BASE.replace('/aiprise/','/other/')+'/application',pinned_identity)!=pinned_identity(BASE)

def test_no_general_url_relaxation():
    for url in (BASE+'?redirect=evil',BASE+'#app',BASE.replace('https:','http:'),BASE.replace('jobs.ashbyhq.com','jobs.ashbyhq.com.evil'),BASE.replace('jobs.ashbyhq.com','user@jobs.ashbyhq.com'),BASE.replace('jobs.ashbyhq.com','jobs.ashbyhq.com:443'),BASE+'/application/extra',BASE.replace('ashbyhq.com','lever.co')+'/application'):
        assert posting_identity(url,pinned_identity) is None

def test_provider_patch_is_also_applied_in_github_selector(tmp_path):
    private=tmp_path/'private';(private/'runner').mkdir(parents=True)
    root=tmp_path/'engine';root.mkdir();(root/'fixture.py').write_text('old = 1\n')
    (private/'runner'/'engine-compatibility.patch').write_text('--- a/fixture.py\n+++ b/fixture.py\n@@ -1 +1 @@\n-old = 1\n+old = 2\n')
    assert apply_engine_patch(private,root)
    assert (root/'fixture.py').read_text()=='old = 2\n'

def test_incompatible_patch_stops_before_any_engine_import(tmp_path):
    import subprocess
    import pytest
    private=tmp_path/'private';(private/'runner').mkdir(parents=True)
    root=tmp_path/'engine';root.mkdir();(root/'fixture.py').write_text('different = 1\n')
    (private/'runner'/'engine-compatibility.patch').write_text('--- a/fixture.py\n+++ b/fixture.py\n@@ -1 +1 @@\n-old = 1\n+old = 2\n')
    with pytest.raises(subprocess.CalledProcessError):apply_engine_patch(private,root)
    assert (root/'fixture.py').read_text()=='different = 1\n'

def test_explicit_url_checks_identity_and_history_not_discovery_score():
    import pytest
    from event_runtime_bootstrap import exact_manual_candidate, ManualTargetRejected
    row={'source':'ashby','job_key':'ashby:aiprise:fixture','title':'Senior Engineer','company':'AiPrise','job_url':BASE,'target_url':BASE+'/application','location':'London','employment_type':'Contract','description':'Five years experience'}
    wanted=pinned_identity(BASE)
    got=exact_manual_candidate(row,wanted,pinned_identity,lambda *_:False,Path('.'),[])
    assert got['target_url']==BASE+'/application'
    assert got['verified'] and got['eligible']
    assert exact_manual_candidate({**row,'target_url':BASE.replace('/aiprise/','/other/')},wanted,pinned_identity,lambda *_:False,Path('.'),[]) is None
    with pytest.raises(ManualTargetRejected,match='manual_already_applied'):
        exact_manual_candidate(row,wanted,pinned_identity,lambda *_:True,Path('.'),[])
    with pytest.raises(ManualTargetRejected,match='manual_target_excluded'):
        exact_manual_candidate(row,wanted,pinned_identity,lambda *_:False,Path('.'),['AiPrise'])

def test_hardcoded_vacancy_exclusions_removed():
    import inspect
    from event_runtime_bootstrap import select_candidate,selection_blocked
    assert '41af4efa-a550-484e-afde-a9f5f3807eca' not in inspect.getsource(select_candidate)
    assert selection_blocked({'job_key':'current','job_url':BASE,'target_url':BASE+'/application'},[{'job_key':'prior','job_url':BASE.replace('/aiprise/','/alias/')}],pinned_identity)
