import copy, json, sys, time, unittest, urllib.error
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from submit_only import Client, Stop, execute, preflight, follow, main, ORIGIN, REPO

TASK = '12345678-1234-1234-1234-123456789abc'
DISPATCH = 'abcdef12-1234-1234-1234-123456789abc'
URL = 'https://jobs.ashbyhq.com/fixture/3763c791-a387-4078-9ca4-00cbfbf9b1a6/application'

def snapshot(state='ACTION_REQUIRED', outcome='ATS_REVIEW_READY'):
    return {'available':True, 'tasks':[{'task_id':TASK, 'target_url':URL, 'state':state, 'outcome':outcome, 'stop_requested':False,
        'retained_browser':{'available':True, 'expires_at':int(time.time())+600}}],
        'submission':{'enabled':True,'available':True},
        'dispatch':{'schema_ready':True,'manual_ready':True,'active':None,'used_24h':0,'daily_limit':5}}

class Fake:
    def __init__(self, before=None, after=None, ack=None, runs=None):
        self.before=before or snapshot();self.after=after or snapshot('SUBMITTED','SUBMITTED');self.posted=False;self.calls=[]
        self.ack=ack or {'queued':True,'task_id':TASK,'dispatch':{'status':'accepted','scope':'manual','dispatch_id':DISPATCH}}
        self.runs=runs or [{'id':123,'display_title':'Continuous fill '+DISPATCH,'event':'workflow_dispatch','head_branch':'main','status':'completed','conclusion':'success'}]
    def request(self, destination, body=None):
        self.calls.append((destination,copy.deepcopy(body)))
        if destination=='runs':return {'workflow_runs':self.runs}
        if body is not None:self.posted=True;return self.ack
        return self.after if self.posted else self.before

def run(client, **kwargs):
    return execute(client,TASK,URL,operation='submit',confirm_submit='YES',confirm_no_submission=True,**kwargs)

class SubmitOnly(unittest.TestCase):
    def test_read_only_default_never_mutates(self):
        c=Fake();r=execute(c,TASK,URL,operation='verify_only',confirm_submit='NO',confirm_no_submission=False)
        self.assertEqual(r['status'],'VERIFIED_NO_MUTATION');self.assertEqual(c.calls,[('owner',None)])

    def test_both_review_ready_states_supported(self):
        for state,outcome in [('ACTION_REQUIRED','ATS_REVIEW_READY'),('DRY_RUN_READY','READY_TO_SUBMIT')]:
            self.assertEqual(preflight(snapshot(state,outcome),TASK,URL)['task_id'],TASK)

    def test_one_authorization_delegates_without_permit_or_browser_calls(self):
        c=Fake();self.assertEqual(run(c)['status'],'SUBMITTED')
        posts=[b for _,b in c.calls if b is not None]
        self.assertEqual(posts,[{'action':'resume_parked','task_id':TASK,'confirm_no_submission':True,'confirm_submit':True}])
        self.assertFalse(any('permit' in b for b in posts))

    def test_fresh_explicit_authorization_required_before_requests(self):
        for confirm,no_submission,attempt in [('NO',True,'1'),('YES',False,'1'),('YES',True,'2')]:
            c=Fake()
            with self.assertRaisesRegex(Stop,'FRESH_EXPLICIT'):execute(c,TASK,URL,operation='submit',confirm_submit=confirm,confirm_no_submission=no_submission,run_attempt=attempt)
            self.assertFalse(c.calls)

    def test_submit_requires_first_workflow_attempt(self):
        c=Fake();self.assertEqual(run(c,run_attempt='1')['execution_run_id'],123)

    def test_invalid_identity_or_different_url_refused(self):
        for task,url in [('bad',URL),(TASK,URL.replace('3763c791','4763c791')),(TASK,'https://evil.invalid/job')]:
            with self.assertRaises(Stop):preflight(snapshot(),task,url)

    def test_uncertain_challenge_submitted_or_cancelled_not_a_review(self):
        for state,outcome in [('UNKNOWN_OUTCOME','SUBMISSION_UNCERTAIN'),('ACTION_REQUIRED','CAPTCHA_REQUIRED'),('SUBMITTED','SUBMITTED'),('CANCELLED','CANCELLED'),('BLOCKED','FORM_ERROR')]:
            with self.assertRaisesRegex(Stop,'NOT_REVIEW_READY'):preflight(snapshot(state,outcome),TASK,URL)

    def test_lost_expired_or_stopped_browser_refused(self):
        for change in [{'available':False},{'expires_at':1},{'expires_at':True}]:
            s=snapshot();s['tasks'][0]['retained_browser'].update(change)
            with self.assertRaisesRegex(Stop,'BROWSER_UNAVAILABLE'):preflight(s,TASK,URL)
        s=snapshot();s['tasks'][0]['stop_requested']=True
        with self.assertRaises(Stop):preflight(s,TASK,URL)

    def test_policy_quota_and_other_execution_fences(self):
        for target,key,value in [('submission','enabled',False),('submission','available',False),('dispatch','active',{'state':'blocked'}),('dispatch','manual_ready',False),('dispatch','used_24h',5),('dispatch','used_24h',True)]:
            s=snapshot();s[target][key]=value
            with self.assertRaises(Stop):preflight(s,TASK,URL)
        for state in ('QUEUED','CLAIMED','UNKNOWN_OUTCOME'):
            s=snapshot();s['tasks'].append({'task_id':'other','state':state})
            with self.assertRaisesRegex(Stop,'OTHER_EXECUTION'):preflight(s,TASK,URL)

    def test_authorization_response_loss_never_replays_post(self):
        c=Fake();original=c.request
        def request(dest,body=None):
            if body is not None:c.calls.append((dest,body));raise Stop('REQUEST_ACKNOWLEDGEMENT_UNAVAILABLE')
            return original(dest,body)
        c.request=request
        with self.assertRaisesRegex(Stop,'ACK_UNCERTAIN'):run(c)
        self.assertEqual(sum(b is not None for _,b in c.calls),1)

    def test_quota_fenced_or_mismatched_dispatch_is_not_retried(self):
        for dispatch in [{'status':'idle_or_fenced'},{'status':'accepted','scope':'continuous','dispatch_id':DISPATCH}]:
            c=Fake(ack={'queued':True,'task_id':TASK,'dispatch':dispatch})
            with self.assertRaisesRegex(Stop,'DISPATCH_NOT_CONFIRMED'):run(c)
            self.assertEqual(sum(b is not None for _,b in c.calls),1)

    def test_green_child_without_confirmed_submission_is_not_success(self):
        c=Fake(after=snapshot('BLOCKED','VALIDATION_ERROR'))
        with self.assertRaisesRegex(Stop,'NO_CONFIRMED_EMPLOYER_SUBMISSION'):run(c)

    def test_submitted_task_without_successful_persistence_workflow_is_not_success(self):
        c=Fake();c.runs[0]['conclusion']='failure'
        with self.assertRaisesRegex(Stop,'WORKFLOW_FAILED'):run(c)

    def test_pending_timeout_does_not_retry_mutation(self):
        c=Fake(after=snapshot('CLAIMED',None));c.runs[0]['status']='in_progress'
        now=[0]
        def sleep(n):now[0]+=n
        c.posted=True
        with self.assertRaisesRegex(Stop,'STILL_PENDING'):follow(c,TASK,URL,DISPATCH,seconds=2,clock=lambda:now[0],sleep=sleep)
        self.assertFalse(any(b is not None for _,b in c.calls))

    def test_credentials_scoped_and_redirects_disabled(self):
        c=Client('OWNER_SECRET','GITHUB_SECRET');requests=[]
        class Response:
            def __enter__(self):return self
            def __exit__(self,*a):pass
            def read(self,n):return b'{}'
        def open_(request,**kwargs):requests.append(request);return Response()
        with patch.object(c.opener,'open',side_effect=open_):c.request('owner');c.request('runs')
        self.assertEqual(requests[0].full_url,ORIGIN+'/api/owner/event')
        self.assertNotIn('GITHUB_SECRET',str(requests[0].headers))
        self.assertNotIn('OWNER_SECRET',str(requests[1].headers))
        with self.assertRaises(Stop):c.request('arbitrary')

    def test_workflow_inputs_are_environment_values_not_shell_interpolation(self):
        text=(Path(__file__).resolve().parents[1]/'.github/workflows/submit-only.yml').read_text()
        self.assertIn('default: verify_only',text)
        self.assertIn('group: career-agent-submit-only-request',text)
        self.assertNotIn('group: career-agent-cloud-browser',text)
        self.assertIn('actions: read',text)
        self.assertNotIn('run: ${{',text)

    def test_non_owner_cannot_use_the_cli_entry_point(self):
        with patch.dict('os.environ',{'GITHUB_ACTOR':'other'},clear=True),patch('sys.argv',['submit_only','--task-id',TASK,'--expected-url',URL]),patch('submit_only.Client') as client,patch('builtins.print'):
            self.assertEqual(main(),1);client.assert_not_called()

    def test_missing_owner_secret_stops_before_any_network(self):
        with patch.dict('os.environ',{'GITHUB_ACTOR':'anuroop258'},clear=True),patch('sys.argv',['submit_only','--task-id',TASK,'--expected-url',URL]),patch('submit_only.Client') as client,patch('builtins.print'):
            self.assertEqual(main(),1);client.assert_not_called()

if __name__=='__main__':unittest.main()
