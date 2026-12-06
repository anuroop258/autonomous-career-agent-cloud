import base64,sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
import event_runtime_bootstrap as bootstrap
import vacancy_ranking as vr
class ManualIntegration(unittest.TestCase):
 def test_conflict_evidence_idempotent(self):
    task={'task_id':'4eccaf98-ba19-42ea-b040-e0976d4dadfe'}
    with patch.object(bootstrap,'api',side_effect=[(422,{}),(200,{'type':'file','size':7,'sha':bootstrap.git_blob_sha(b'fixture'),'encoding':'none','content':''})]) as api:
        bootstrap.preserve_state_conflict('https://api.github.com/repos/example/fixture','fixture',task,'fixture')
        self.assertEqual(api.call_count,2)
    with patch.object(bootstrap,'api',side_effect=[(422,{}),(200,{'type':'file','size':9,'sha':bootstrap.git_blob_sha(b'different'),'encoding':'none','content':''})]):
        with self.assertRaises(RuntimeError):bootstrap.preserve_state_conflict('https://api.github.com/repos/example/fixture','fixture',task,'fixture')
 def test_required_terminal_ack(self):
    with patch.dict(bootstrap.os.environ,{'CLOUD_CONTROL_API_KEY':'fixture'}),patch.object(bootstrap,'api',return_value=(409,{})):
        with self.assertRaises(RuntimeError):bootstrap.visible_result('a'*32,'state_conflict',required=True)
 def test_rotation_and_payment(self):
    a={'company':'Hevo','title':'AI Engineer','job_key':'1'}
    b={'company':'Zeta','title':'AI Engineer','job_key':'2'}
    self.assertEqual(vr.choose_candidate([(a,90,None),(b,80,None)],[{'company':'Hevo'}]),b)
    row={'title':'AI Intern','description':'Paid internship for fresh graduates','employment_type':'Intern'}
    self.assertEqual(vr.employment_allowed(row,{},True),'paid_internship')
    self.assertIsNone(vr.employment_allowed(row,{},False))
    self.assertIsNone(vr.employment_allowed(dict(row,description='Unpaid internship'),{},True))
    self.assertIsNone(vr.employment_allowed(dict(row,description='Internship'),{},True))
