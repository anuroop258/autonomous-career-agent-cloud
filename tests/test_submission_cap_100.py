import pathlib,sqlite3,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]

class CapMigration(unittest.TestCase):
 def test_widen_policy_preserves_enabled_state_and_existing_ledger(self):
  db=sqlite3.connect(':memory:')
  for name in ['014_event_delivery_preview','020_submission_intents','023_submission_execution_fence']:
   db.executescript((ROOT/'migrations'/(name+'.sql')).read_text())
  db.execute('UPDATE event_submission_policy SET enabled=1,daily_cap=1,updated_at=42')
  db.execute("INSERT INTO event_submission_intents(task_id,job_key,posting_identity,attempt,lease,permit,created_at,state,updated_at,armed_at) VALUES('old','old','lever:fixture:id',3,'lease','permit',1,'UNCERTAIN',2,1)")
  before=db.execute('SELECT * FROM event_submission_intents').fetchall()
  db.executescript((ROOT/'migrations/024_submission_cap_100.sql').read_text())
  self.assertEqual(db.execute('SELECT * FROM event_submission_policy').fetchall(),[(1,1,1,42)])
  self.assertEqual(db.execute('SELECT * FROM event_submission_intents').fetchall(),before)
  db.execute('UPDATE event_submission_policy SET daily_cap=100')
  with self.assertRaises(sqlite3.IntegrityError):db.execute('UPDATE event_submission_policy SET daily_cap=101')
  self.assertEqual(db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='trigger'").fetchone()[0],3)

if __name__=='__main__':unittest.main()
