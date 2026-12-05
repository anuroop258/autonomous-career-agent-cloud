import pathlib,sqlite3,unittest,re
ROOT=pathlib.Path(__file__).resolve().parents[1]
class DispatchSQL(unittest.TestCase):
 def setUp(self):
  self.db=sqlite3.connect(':memory:')
  self.db.executescript("""CREATE TABLE event_automation_control(singleton INTEGER,enabled INTEGER);INSERT INTO event_automation_control VALUES(1,1);
  CREATE TABLE event_application_tasks(origin TEXT,state TEXT,stop_requested INTEGER,retry_after INTEGER);
  CREATE TABLE tasks(status TEXT);""")
  self.db.executescript((ROOT/'migrations/021_continuous_dispatch.sql').read_text())
  self.sql=re.search(r'export const reserveSql=`(.*?)`;', (ROOT/'functions/_lib/continuous_dispatch.js').read_text(),re.S)[1]
 def reserve(self,i='a',t=1000,cap=5):return self.db.execute(self.sql,(i,t,t,t,t-86400,cap)).fetchone()
 def queue(self,origin='continuous',state='QUEUED'):self.db.execute('INSERT INTO event_application_tasks VALUES(?,?,0,0)',(origin,state))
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
if __name__=='__main__':unittest.main()
