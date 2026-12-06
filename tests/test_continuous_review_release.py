"""Queue continuation decision: no employer network or live submission."""
import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import can_release_review_task,HUMAN_REQUIRED_OUTCOMES,state_matches_metadata,git_blob_sha
class ReviewRelease(unittest.TestCase):
 def test_human_action_is_terminal_for_this_dispatch_not_the_queue(self):
  for outcome in HUMAN_REQUIRED_OUTCOMES:
   self.assertTrue(can_release_review_task({'status':'ACTION_REQUIRED','outcome':outcome,'applications_submitted':0},'encrypted-state-persisted'))
 def test_no_release_without_state_or_exact_zero_submission(self):
  good={'status':'ACTION_REQUIRED','outcome':'CAPTCHA_REQUIRED','applications_submitted':0}
  self.assertFalse(can_release_review_task(good,None))
  for count in (None,1,2):
   self.assertFalse(can_release_review_task({**good,'applications_submitted':count},'state'))
  for status in ('CLAIMED','QUEUED','UNKNOWN_OUTCOME','STATE_PERSISTENCE_INCOMPLETE'):
   self.assertFalse(can_release_review_task({**good,'status':status},'state'))
  for outcome in ('SUBMISSION_UNCERTAIN','UNEXPECTED_SUBMISSION','TIMEOUT','UNKNOWN'):
   self.assertFalse(can_release_review_task({**good,'outcome':outcome},'state'))
 def test_large_ciphertext_metadata_cas(self):
  data=b'x'*1100600
  metadata={'type':'file','size':len(data),'sha':git_blob_sha(data),'encoding':'none','content':''}
  self.assertTrue(state_matches_metadata(metadata,data))
  self.assertFalse(state_matches_metadata(metadata,b'y'+data[1:]))
  self.assertFalse(state_matches_metadata(dict(metadata,size=1),data))
  self.assertFalse(state_matches_metadata(dict(metadata,sha='0'*40),data))
  self.assertFalse(state_matches_metadata(dict(metadata,type='symlink'),data))
  self.assertEqual(git_blob_sha(b'hello\n'),'ce013625030ba8dba906f756967f9e9ca394464a')
if __name__=='__main__':unittest.main()
