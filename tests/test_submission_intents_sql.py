import sqlite3, pathlib, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
class TestSubmissionSchema(unittest.TestCase):
 def test_defaults_and_one_shot_constraints(self):
  db=sqlite3.connect(':memory:')
  db.executescript((ROOT/'migrations/014_event_delivery_preview.sql').read_text())
  db.executescript((ROOT/'migrations/020_submission_intents.sql').read_text())
  self.assertEqual(db.execute('select enabled,daily_cap from event_submission_policy').fetchone(),(0,1))
  sql="insert into event_submission_intents values(?,?,?,?,?,?,?,'RESERVED',null,null,?)"
  db.execute(sql,('a','job-a','ashby:x:1',1,'l','p',1,1))
  with self.assertRaises(sqlite3.IntegrityError):db.execute(sql,('b','job-b','ashby:x:1',1,'l2','p2',1,1))
  with self.assertRaises(sqlite3.IntegrityError):db.execute(sql,('a','job-c','ashby:x:2',1,'l2','p3',1,1))

 def setup_execution(self):
  db=sqlite3.connect(':memory:')
  db.executescript((ROOT/'migrations/014_event_delivery_preview.sql').read_text())
  db.executescript((ROOT/'migrations/020_submission_intents.sql').read_text())
  db.executescript((ROOT/'migrations/023_submission_execution_fence.sql').read_text())
  for col,typ in [('launch_started','INTEGER DEFAULT 1'),('origin',"TEXT DEFAULT 'continuous'"),('last_verified_at','INTEGER DEFAULT 100'),('resume_lease','TEXT')]:
   db.execute(f'ALTER TABLE event_application_tasks ADD COLUMN {col} {typ}')
  db.execute("CREATE TABLE tasks(status TEXT)")
  db.execute("CREATE TABLE event_automation_control(singleton INTEGER,enabled INTEGER)")
  db.execute("INSERT INTO event_automation_control VALUES(1,1)")
  db.execute("UPDATE event_submission_policy SET enabled=1")
  db.execute("INSERT INTO event_application_tasks(task_id,job_key,payload,payload_hash,state,created_at,updated_at,attempt,lease,lease_until) VALUES('t','job','{}','hash','CLAIMED',100,100,1,'l',400)")
  db.execute("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at) VALUES('t','job','ashby:x:1',1,'l','permit',100,'RESERVED',100)")
  return db
 def test_reserved_task_cannot_be_requeued_and_expiry_fences_it(self):
  db=self.setup_execution()
  with self.assertRaises(sqlite3.IntegrityError):db.execute("UPDATE event_application_tasks SET state='QUEUED' WHERE task_id='t'")
  db.execute("UPDATE event_application_tasks SET state='CANCELLED',outcome='TIMEOUT' WHERE task_id='t'")
  self.assertEqual(db.execute("SELECT state,outcome,stop_requested FROM event_application_tasks").fetchone(),('UNKNOWN_OUTCOME','SUBMISSION_UNCERTAIN',1))
 def test_confirmed_receipt_survives_crash_or_late_finish(self):
  db=self.setup_execution()
  db.execute("UPDATE event_submission_intents SET armed_at=101,state='CONFIRMED',confirmation_kind='provider_receipt',evidence_sha256='hash'")
  db.execute("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='LEASE_EXPIRED' WHERE task_id='t'")
  self.assertEqual(db.execute("SELECT state,outcome,stop_requested FROM event_application_tasks").fetchone(),('BLOCKED','SUBMITTED',1))
  with self.assertRaises(sqlite3.IntegrityError):db.execute("UPDATE event_application_tasks SET state='QUEUED' WHERE task_id='t'")
 def test_arming_is_one_use_and_checks_stop_policy(self):
  import re
  db=self.setup_execution()
  sql=re.search(r'const armed=await db\.prepare\(\x60(.*?)\x60\)\.bind', (ROOT/'functions/api/submission-intent.js').read_text(),re.S)[1]
  args=(102,102,'t','l','permit',102,102-900)
  db.execute("UPDATE event_application_tasks SET stop_requested=1")
  self.assertIsNone(db.execute(sql,args).fetchone())
  db.execute("UPDATE event_application_tasks SET stop_requested=0")
  db.execute("UPDATE event_submission_policy SET enabled=0")
  self.assertIsNone(db.execute(sql,args).fetchone())
  db.execute("UPDATE event_submission_policy SET enabled=1")
  self.assertEqual(db.execute(sql,args).fetchone(),(102,))
  self.assertIsNone(db.execute(sql,args).fetchone())
 def test_owner_batch_permit_requires_explicit_authorization_not_master_discovery(self):
  import re
  db=self.setup_execution()
  db.execute("UPDATE event_automation_control SET enabled=0")
  db.execute("UPDATE event_application_tasks SET origin='manual',payload=?",('{"source":"owner_url","owner_authorized_fill":true}',))
  sql=re.search(r'const armed=await db\.prepare\(\x60(.*?)\x60\)\.bind', (ROOT/'functions/api/submission-intent.js').read_text(),re.S)[1]
  args=(102,102,'t','l','permit',102,102-900)
  self.assertIsNone(db.execute(sql,args).fetchone())
  db.execute("UPDATE event_application_tasks SET payload=?",('{"source":"owner_url","owner_authorized_fill":true,"owner_authorized_submit":true}',))
  self.assertEqual(db.execute(sql,args).fetchone(),(102,))

 def test_parked_resume_permit_requires_original_lease_and_explicit_submit(self):
  import re
  db=self.setup_execution()
  db.execute("UPDATE event_automation_control SET enabled=0")
  db.execute("UPDATE event_application_tasks SET origin='manual',payload=?",('{"source":"official","parked_resume":true,"owner_authorized_fill":true,"owner_authorized_submit":true}',))
  sql=re.search(r'const armed=await db\.prepare\(\x60(.*?)\x60\)\.bind', (ROOT/'functions/api/submission-intent.js').read_text(),re.S)[1]
  args=(102,102,'t','l','permit',102,102-900)
  self.assertIsNone(db.execute(sql,args).fetchone())
  db.execute("UPDATE event_application_tasks SET resume_lease='original-lease'")
  self.assertEqual(db.execute(sql,args).fetchone(),(102,))

if __name__=='__main__':unittest.main()

