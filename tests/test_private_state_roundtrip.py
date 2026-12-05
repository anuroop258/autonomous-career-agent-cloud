import contextlib
import io
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from cryptography.fernet import Fernet
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
import private_bundle
import verify_private_state

class TestPrivateRoundtrip(unittest.TestCase):
    def test_roundtrip_and_wrong_key(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)/"root"
            root.mkdir()
            (root/"profile.json").write_text("{}")
            (root/"resume").mkdir()
            (root/"resume"/"master_resume.tex").write_text("synthetic")
            (root/"cloud_private"/"sessions").mkdir(parents=True)
            (root/"cloud_private"/"sessions"/"naukri.json").write_text('{"cookies":[],"origins":[]}')
            with contextlib.closing(sqlite3.connect(root/"applications.db")) as db:
                db.execute("CREATE TABLE applications (id INTEGER)")
                db.commit()
            key=Fernet.generate_key()
            bundle=Path(temp)/"bundle.enc"
            with contextlib.redirect_stdout(io.StringIO()):
                private_bundle.encrypt(root,bundle,key)
            before=bundle.read_bytes()
            result=verify_private_state.verify(bundle,key)
            self.assertEqual(result["bundle_files"],4)
            self.assertEqual(result["databases"],1)
            self.assertEqual(result["sessions"],1)
            self.assertEqual(result["nonempty_sessions"],0)
            self.assertEqual(bundle.read_bytes(),before)
            with self.assertRaises(Exception):
                verify_private_state.verify(bundle,Fernet.generate_key())
