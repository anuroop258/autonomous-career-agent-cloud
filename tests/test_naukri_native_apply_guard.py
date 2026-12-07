"""Fast, dependency-free tests of the native Apply guard using the actual methods.

The browser controls below are fakes; these tests do not contact Naukri.
"""
import ast
import asyncio
from pathlib import Path
import re
import unittest
from urllib.parse import urlsplit, urljoin

source = ast.parse((Path(__file__).resolve().parents[1] / "naukri_agent.py").read_text(encoding="utf-8"))
cls = next(n for n in source.body if isinstance(n, ast.ClassDef) and n.name == "NaukriAgent")
cls.body = [n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in {"native_host", "click_native_apply_once"}]
ns = {"urlsplit": urlsplit, "urljoin": urljoin, "re": re}
exec(compile(ast.fix_missing_locations(ast.Module(body=[cls], type_ignores=[])), "naukri_agent.py", "exec"), ns)
Agent = ns["NaukriAgent"]
JOB = "https://www.naukri.com/job-listings-example-123456"

class Control:
    def __init__(self, href="", failure=False):
        self.href, self.failure, self.clicks = href, failure, 0
    async def is_visible(self): return True
    async def is_disabled(self): return False
    async def get_attribute(self, key): return self.href if key == "href" else None
    async def scroll_into_view_if_needed(self): pass
    async def click(self, **kwargs):
        self.clicks += 1
        if self.failure: raise TimeoutError("click acknowledgement lost")

class Locator:
    def __init__(self, controls): self.controls = controls
    def or_(self, other): return Locator(self.controls + other.controls)
    async def count(self): return len(self.controls)
    def nth(self, i): return self.controls[i]

class Page:
    url = JOB
    def __init__(self, controls): self.controls = controls
    def get_by_role(self, role, **kwargs):
        return Locator(self.controls if role == "button" else [])

class Tests(unittest.IsolatedAsyncioTestCase):
    def agent(self, allowed=True, dry=False):
        a = Agent()
        a.native_only = True
        a.dry_run = dry
        a.native_attempt_armed = False
        a.calls = 0
        async def guard(*args):
            a.calls += 1
            return allowed
        a.native_submit_guard = guard
        return a

    async def apply(self, agent, controls):
        return await agent.click_native_apply_once(Page(controls), JOB, "AI Intern", "Example", {"eligible": True})

    async def test_authorized_once(self):
        a, c = self.agent(), Control()
        self.assertTrue(await self.apply(a, [c]))
        self.assertFalse(await self.apply(a, [c]))
        self.assertEqual((a.calls, c.clicks), (1, 1))

    async def test_dry_run_and_denied(self):
        for a in (self.agent(dry=True), self.agent(allowed=False)):
            c = Control()
            self.assertFalse(await self.apply(a, [c]))
            self.assertEqual(c.clicks, 0)
            self.assertFalse(a.native_attempt_armed)

    async def test_ambiguous_and_external(self):
        for controls in ([Control(), Control()], [Control("https://example.org/apply")]):
            a = self.agent()
            self.assertFalse(await self.apply(a, controls))
            self.assertEqual(a.calls, 0)
            self.assertTrue(all(c.clicks == 0 for c in controls))

    async def test_click_timeout_not_retried(self):
        a, c = self.agent(), Control(failure=True)
        with self.assertRaises(TimeoutError):
            await self.apply(a, [c])
        self.assertTrue(a.native_attempt_armed)
        self.assertFalse(await self.apply(a, [c]))
        self.assertEqual(c.clicks, 1)

    async def test_lost_guard_acknowledgement(self):
        a, c = self.agent(), Control()
        async def fail(*args): raise TimeoutError("lost reservation response")
        a.native_submit_guard = fail
        with self.assertRaises(TimeoutError):
            await self.apply(a, [c])
        self.assertTrue(a.native_attempt_armed)
        self.assertEqual(c.clicks, 0)

    def test_host_validation(self):
        self.assertTrue(Agent.native_host(JOB))
        for url in ("https://naukri.com.evil.test", "https://evil.test/naukri.com", "http://www.naukri.com", "https://naukri.com@evil.test", "https://www.naukri.com:444"):
            self.assertFalse(Agent.native_host(url))

if __name__ == "__main__":
    unittest.main()
