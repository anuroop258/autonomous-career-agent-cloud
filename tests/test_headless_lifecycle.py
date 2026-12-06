import asyncio,sqlite3,unittest
from unittest.mock import patch
from src.application.common.headless_lifecycle import run_owned_job,HeadlessReviewRequired,enabled
class Page:
 def __init__(self):self.closed=False
 def is_closed(self):return self.closed
 async def close(self):self.closed=True
class Context:
 def __init__(self):self.controller=Page();self.unrelated=Page();self.pages=[self.controller,self.unrelated]
class Agent:
 def __init__(self,status,persist=True):
  self.status=status;self.persist=persist;self.con=sqlite3.connect(':memory:')
  self.con.execute('create table applications(job_url text,status text)')
 async def process_job(self,context,url):
  context.pages.extend([Page(),Page()])
  if self.persist:self.con.execute('insert into applications values(?,?)',(url,self.status));self.con.commit()
  return self.status
class Lifecycle(unittest.IsolatedAsyncioTestCase):
 async def test_completed_closes_only_owned_pages(self):
  for portal in ['naukri','indeed']:
   context=Context()
   self.assertEqual(await run_owned_job(Agent('applied'),context,'job',portal),'applied')
   self.assertFalse(context.controller.closed);self.assertFalse(context.unrelated.closed)
   self.assertTrue(all(p.closed for p in context.pages[2:]))
 async def test_skip_cleanup(self):
  c=Context();await run_owned_job(Agent('low_match'),c,'job','indeed');self.assertTrue(all(p.closed for p in c.pages[2:]))
 async def test_challenge_or_uncertainty_stops_and_preserves(self):
  for status in ['blocked','submission_unconfirmed','dry_run_complete','external_submitted','unknown_question']:
   c=Context();e=[]
   async def evidence(pages,portal,url,outcome):e.append((len(pages),outcome))
   with self.assertRaises(HeadlessReviewRequired):await run_owned_job(Agent(status),c,'job','naukri',evidence=evidence)
   self.assertEqual(e,[(2,status)]);self.assertFalse(any(p.closed for p in c.pages))
 async def test_failed_history_write_stops(self):
  c=Context()
  async def evidence(*args):self.assertEqual(args[-1],'history_not_persisted')
  with self.assertRaises(HeadlessReviewRequired):await run_owned_job(Agent('applied',False),c,'job','indeed',evidence=evidence)
  self.assertFalse(c.pages[-1].closed)
 async def test_timeout_stops(self):
  c=Context();a=Agent('applied')
  async def hung(context,url):context.pages.append(Page());await asyncio.sleep(1)
  a.process_job=hung
  async def evidence(*args):self.assertEqual(args[-1],'job_timeout')
  with self.assertRaises(HeadlessReviewRequired):await run_owned_job(a,c,'job','indeed',timeout=.01,evidence=evidence)
 async def test_cleanup_failure_stops(self):
  c=Context();a=Agent('applied')
  original=a.process_job
  async def bad(context,url):
   r=await original(context,url)
   async def fail():raise OSError()
   context.pages[-1].close=fail
   return r
  a.process_job=bad
  async def evidence(*args):self.assertEqual(args[-1],'owned_tab_cleanup_failed')
  with self.assertRaises(HeadlessReviewRequired):await run_owned_job(a,c,'job','naukri',evidence=evidence)
 def test_local_and_other_providers_unchanged(self):
  with patch.dict('os.environ',{},clear=True):self.assertFalse(enabled())
  with patch.dict('os.environ',{'GITHUB_ACTIONS':'true','CAREER_AGENT_CLOUD_RUN':'1','CAREER_AGENT_HEADLESS_CLEANUP':'1','JOB_AGENT_PLATFORM':'linkedin'},clear=True):self.assertFalse(enabled())
  with patch.dict('os.environ',{'GITHUB_ACTIONS':'true','CAREER_AGENT_CLOUD_RUN':'1','CAREER_AGENT_HEADLESS_CLEANUP':'1','JOB_AGENT_PLATFORM':'indeed'},clear=True):self.assertTrue(enabled())
