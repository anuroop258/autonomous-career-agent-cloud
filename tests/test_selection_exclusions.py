import unittest,sys
from pathlib import Path
from urllib.parse import urlsplit
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import selection_blocked,safe_rejection
def identity(url):
    u=urlsplit(url);p=u.path.strip('/').split('/')
    return ('ashby',p[0],p[1]) if u.hostname=='jobs.ashbyhq.com' and len(p)>=2 else None
class Selection(unittest.TestCase):
    def test_old_task_and_alias_are_excluded(self):
        base='https://jobs.ashbyhq.com/example/41af4efa-a550-484e-afde-a9f5f3807eca'
        row={'job_key':'new','job_url':base,'target_url':base+'/application'}
        self.assertTrue(selection_blocked(row,[{'job_key':'new'}],identity))
        self.assertTrue(selection_blocked(row,[{'job_key':'old','target_url':base.replace('example','other')+'/application'}],identity))
        self.assertFalse(selection_blocked(row,[{'job_key':'other','target_url':base.replace('41af4efa','51af4efa')}],identity))
    def test_only_allowlisted_diagnostics_are_logged(self):
        self.assertEqual(safe_rejection({'detail':'Existing task requires reconciliation; no duplicate or uncertain retry'}),'Existing task requires reconciliation; no duplicate or uncertain retry')
        self.assertEqual(safe_rejection({'detail':'private fixture'}),'Unclassified controller rejection')
if __name__=='__main__':unittest.main()
