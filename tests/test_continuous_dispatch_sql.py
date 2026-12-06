import pathlib,sqlite3,unittest,re
ROOT=pathlib.Path(__file__).resolve().parents[1]
class DispatchSQL(unittest.TestCase):
 def setUp(self):
  self.db=sqlite3.connect(':memory:')
  self.db.executescript("""CREATE TABLE event_automation_control(singleton INTEGER,enabled INTEGER);INSERT INTO event_automation_control VALUES(1,1);
  CREATE TABLE event_application_tasks(origin TEXT,state TEXT,stop_requested INTEGER,retry_after INTEGER,task_id TEXT,payload TEXT,created_at INTEGER,resume_lease TEXT);
  CREATE TABLE tasks(status TEXT);""")
  self.db.executescript((ROOT/'migrations/021_continuous_dispatch.sql').read_text())
  self.db.executescript((ROOT/'migrations/022_owner_url_dispatch_scope.sql').read_text())
  self.sql=re.search(r'export const reserveSql=`(.*?)`;', (ROOT/'functions/_lib/continuous_dispatch.js').read_text(),re.S)[1]
  self.manual_sql=re.search(r'export const manualReserveSql=`(.*?)`;', (ROOT/'functions/_lib/continuous_dispatch.js').read_text(),re.S)[1]
 def reserve_manual(self,i='a',t=1000,cap=5):return self.db.execute(self.manual_sql,(i,t,t,t,t-86400,cap)).fetchone()
 def reserve(self,i='a',t=1000,cap=5):return self.db.execute(self.sql,(i,t,t,t,t-86400,cap)).fetchone()
 def queue(self,origin='continuous',state='QUEUED'):self.db.execute('INSERT INTO event_application_tasks(origin,state,stop_requested,retry_after) VALUES(?,?,0,0)',(origin,state))
 def test_empty_and_paused(self):
  self.assertIsNone(self.reserve());self.queue();self.db.execute('UPDATE event_automation_control SET enabled=0');self.assertIsNone(self.reserve())
 def test_only_one_active_and_uncertain_blocks(self):
  self.queue();self.assertEqual(self.reserve(),('a',));self.assertIsNone(self.reserve('b'))
  self.db.execute("UPDATE event_continuous_dispatch SET state='blocked'");self.assertIsNone(self.reserve('b'))
  self.db.execute("UPDATE event_continuous_dispatch SET state='finished'");self.assertEqual(self.reserve('b'),('b',))
 def test_manual_or_legacy_or_unknown_blocks(self):
  self.queue();self.queue('manual');self.assertIsNone(self.reserve())
  self.db.execute("DELETE FROM event_application_tasks WHERE origin='manual'");self.queue(state='UNKNOWN_OUTCOME');self.assertIsNone(self.reserve())
  self.db.execute("DELETE FROM event_application_tasks WHERE state='UNKNOWN_OUTCOME'");self.db.execute("INSERT INTO tasks VALUES('running')");self.assertIsNone(self.reserve())
 def test_cap(self):
  self.queue();self.assertEqual(self.reserve(cap=1),('a',))
  self.db.execute("UPDATE event_continuous_dispatch SET state='finished'");self.assertIsNone(self.reserve('b',cap=1))
 def owner_url(self,task_id,created_at):
  self.db.execute("INSERT INTO event_application_tasks(origin,state,stop_requested,retry_after,task_id,payload,created_at) VALUES('manual','QUEUED',0,0,?,?,?)",(task_id,'{"source":"owner_url","owner_authorized_fill":true}',created_at))
 def test_manual_fifo_and_exact_reservation(self):
  self.owner_url('first',1);self.owner_url('second',1)
  self.assertEqual(self.reserve_manual(),('a','first'))
  self.assertIsNone(self.reserve_manual('b'))
  self.db.execute("UPDATE event_application_tasks SET state='ACTION_REQUIRED' WHERE task_id='first'")
  self.db.execute("UPDATE event_continuous_dispatch SET state='finished'")
  self.assertEqual(self.reserve_manual('b'),('b','second'))
 def test_parked_resume_uses_existing_manual_lane(self):
  self.db.execute("INSERT INTO event_application_tasks(origin,state,stop_requested,retry_after,task_id,payload,created_at,resume_lease) VALUES('manual','QUEUED',0,0,'resumed','{\"source\":\"official\",\"parked_resume\":true}',1,'previous-lease')")
  self.assertEqual(self.reserve_manual(),('a','resumed'))
 def test_manual_scope_respects_cap_and_unknown(self):
  self.owner_url('first',1);self.owner_url('second',2)
  self.assertEqual(self.reserve_manual(cap=1),('a','first'))
  self.db.execute("UPDATE event_continuous_dispatch SET state='finished'")
  self.db.execute("UPDATE event_application_tasks SET state='ACTION_REQUIRED' WHERE task_id='first'")
  self.assertIsNone(self.reserve_manual('b',cap=1))
  self.db.execute("UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME' WHERE task_id='first'")
  self.assertIsNone(self.reserve_manual('b',cap=5))
 def test_visible_requests_fence_both_scopes(self):
  self.queue()
  self.db.execute("INSERT INTO visible_fill_requests VALUES('v','accepted',1000)")
  self.assertIsNone(self.reserve())
  self.owner_url('first',1)
  self.assertIsNone(self.reserve_manual())
  self.db.execute("UPDATE visible_fill_requests SET status='completed'")
  self.assertEqual(self.reserve_manual(),('a','first'))
if __name__=='__main__':unittest.main()
