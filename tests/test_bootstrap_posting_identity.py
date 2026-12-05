"""Exercise the compatibility boundary with the pinned V7 identity behavior."""
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import posting_identity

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
