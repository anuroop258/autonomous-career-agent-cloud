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
if __name__=='__main__':unittest.main()
