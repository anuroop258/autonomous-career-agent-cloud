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
