"""Queue continuation decision: no employer network or live submission."""
import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from event_runtime_bootstrap import can_release_review_task,HUMAN_REQUIRED_OUTCOMES,KNOWN_NON_SUBMIT_FAILURES,REVIEW_OUTCOMES,state_matches_metadata,git_blob_sha,application_summary
class ReviewRelease(unittest.TestCase):
 def test_human_action_is_terminal_for_this_dispatch_not_the_queue(self):
  for outcome in HUMAN_REQUIRED_OUTCOMES:
   self.assertTrue(can_release_review_task({'status':'ACTION_REQUIRED','outcome':outcome,'applications_submitted':0},'encrypted-state-persisted'))
 def test_question_assistance_and_legacy_pre_submit_failure_release_only_after_persistence(self):
  for status in ('ACTION_REQUIRED','BLOCKED'):
   result={'status':status,'outcome':'QUESTION_UNRESOLVED','applications_submitted':0}
   self.assertTrue(can_release_review_task(result,'verified-state'))
   self.assertFalse(can_release_review_task(result,None))
   self.assertFalse(can_release_review_task({**result,'applications_submitted':None},'verified-state'))
 def test_no_release_without_state_or_exact_zero_submission(self):
  good={'status':'ACTION_REQUIRED','outcome':'CAPTCHA_REQUIRED','applications_submitted':0}
  self.assertFalse(can_release_review_task(good,None))
  for count in (None,1,2):
   self.assertFalse(can_release_review_task({**good,'applications_submitted':count},'state'))
  for status in ('CLAIMED','QUEUED','UNKNOWN_OUTCOME','STATE_PERSISTENCE_INCOMPLETE'):
   self.assertFalse(can_release_review_task({**good,'status':status},'state'))
  for outcome in ('SUBMISSION_UNCERTAIN','UNEXPECTED_SUBMISSION','TIMEOUT','UNKNOWN'):
   self.assertFalse(can_release_review_task({**good,'outcome':outcome},'state'))
 def test_known_partial_and_failed_applications_release_only_after_persistence(self):
  for status,outcomes in [('BLOCKED',KNOWN_NON_SUBMIT_FAILURES),('ACTION_REQUIRED',REVIEW_OUTCOMES),('DRY_RUN_READY',('READY_TO_SUBMIT',)),('CANCELLED',('CANCELLED',))]:
   for outcome in outcomes:
    r={'status':status,'outcome':outcome,'applications_submitted':0}
    self.assertTrue(can_release_review_task(r,'verified-state'))
    self.assertFalse(can_release_review_task(r,None))
    self.assertFalse(can_release_review_task({**r,'status':'UNKNOWN_OUTCOME'},'verified-state'))
    self.assertFalse(can_release_review_task({**r,'applications_submitted':None},'verified-state'))
    self.assertFalse(can_release_review_task({**r,'applications_submitted':False},'verified-state'))
    self.assertFalse(can_release_review_task({**r,'capture_warnings':['SNAPSHOT_INCOMPLETE_write_IOError']},'verified-state'))
 def test_known_form_error_and_lost_review_do_not_stop_other_vacancies(self):
  for status,outcome in [('BLOCKED','FORM_ERROR'),('ACTION_REQUIRED','RECOVERY_TAB_LOST')]:
   r={'status':status,'outcome':outcome,'applications_submitted':0}
   self.assertTrue(can_release_review_task(r,'persisted-state'))
   for change in ({'status':'UNKNOWN_OUTCOME'},{'applications_submitted':None},{'applications_submitted':1}):
    self.assertFalse(can_release_review_task({**r,**change},'persisted-state'))
   self.assertFalse(can_release_review_task(r,None))
 def test_known_ats_scope_failure_does_not_stop_other_vacancies(self):
  r={'status':'BLOCKED','outcome':'ATS_SCOPE_UNRESOLVED','applications_submitted':0}
  self.assertTrue(can_release_review_task(r,'verified-state'))
  self.assertFalse(can_release_review_task(r,None))
  for change in ({'outcome':'SUBMISSION_UNCERTAIN'},{'status':'UNKNOWN_OUTCOME'},{'applications_submitted':None},{'applications_submitted':1},{'capture_warnings':['SNAPSHOT_INCOMPLETE_write_IOError']}):
   self.assertFalse(can_release_review_task({**r,**change},'verified-state'))
 def test_wrong_terminal_pair_or_uncertain_failure_still_fenced(self):
  for status,outcome in [('BLOCKED','CAPTCHA_REQUIRED'),('ACTION_REQUIRED','ATS_SCOPE_UNRESOLVED'),('BLOCKED','TIMEOUT'),('BLOCKED','FAILED'),('BLOCKED','SUBMISSION_UNCERTAIN'),('BLOCKED','UNEXPECTED_SUBMISSION'),('BLOCKED','ATS_NAVIGATION_AMBIGUOUS'),('STATE_PERSISTENCE_INCOMPLETE','RESUME_TAILORING_REQUIRED')]:
   self.assertFalse(can_release_review_task({'status':status,'outcome':outcome,'applications_submitted':0},'verified-state'))
 def test_summary_reports_submission_only_with_exact_receipt_and_status(self):
  result={'status':'SUBMITTED','outcome':'SUBMITTED','applications_submitted':1,'submission_confirmed':True,'persisted':True,'dispatch_finished':True}
  self.assertIn('Confirmed by controller',application_summary(result))
  for changed in ({'submission_confirmed':False},{'applications_submitted':True},{'status':'BLOCKED'},{'outcome':'UNKNOWN'}):
   self.assertNotIn('Confirmed by controller',application_summary({**result,**changed}))
  self.assertIn('No submission reported',application_summary({'status':'ACTION_REQUIRED','outcome':'CAPTCHA_REQUIRED','applications_submitted':0}))
  self.assertIn('Not confirmed',application_summary({}))
  report=application_summary({'status':'<script>private answer</script>','task_id':'user email','private_bundle':'SECRET','capture_warnings':['private answer']})
  self.assertNotIn('private answer',report)
  self.assertNotIn('user email',report)
  self.assertNotIn('SECRET',report)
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
