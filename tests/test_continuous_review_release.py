"""Queue continuation decision: no employer network or live submission."""
import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import can_release_review_task,HUMAN_REQUIRED_OUTCOMES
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
if __name__=='__main__':unittest.main()
