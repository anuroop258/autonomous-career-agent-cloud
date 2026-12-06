import unittest,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from vacancy_ranking import entry_level_allowed,target_role_allowed
class EntryLevelGate(unittest.TestCase):
 def test_reject_senior_titles(self):
    for title in ['SDE III - Engineering Productivity (AI)','Senior AI Engineer','Software Engineer II','Principal Engineer','Lead Developer']:
        with self.subTest(title=title):self.assertFalse(entry_level_allowed({'title':title,'description':'Python LLM RAG'}))
 def test_reject_experience_minimum(self):
    for jd in ['3+ years of professional experience','Experience: 2-4 years','At least 1 year of relevant experience','Three years of experience','1-3 years of experience']:
        with self.subTest(jd=jd):self.assertFalse(entry_level_allowed({'title':'AI Engineer','description':jd}))
 def test_allow_fresher(self):
    for jd in ['0-2 years of experience','0 to 3 years of experience','Four-year degree. Experience with Python projects.','New graduate. Python and LLM projects.']:
        with self.subTest(jd=jd):self.assertTrue(entry_level_allowed({'title':'Junior AI Engineer','description':jd}))

 def test_target_role_titles(self):
    for title in ['Offensive Security & Threat Hunting Engineer','Sales Engineer','Recruiter','Senior Security AI Engineer','Product Manager']:
        self.assertFalse(target_role_allowed({'title':title}))
    for title in ['AI Engineer','Generative AI Intern','Software Engineer Intern','Python Developer','Data Analyst','Junior Backend Engineer','Machine Learning Engineer']:
        self.assertTrue(target_role_allowed({'title':title}))
