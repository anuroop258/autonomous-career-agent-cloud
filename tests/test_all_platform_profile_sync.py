"""Check synchronization against private local profile data."""
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

def load(path):
    if not path.is_file():
        pytest.skip("Private local profile not configured")
    return json.loads(path.read_text(encoding="utf-8"))

def test_all_platform_full_profiles_match_canonical_root():
    root = load(ROOT / "profile.json")
    for platform in ("indeed", "shine", "glassdoor", "timesjobs", "linkedin"):
        data = load(ROOT / "platforms" / platform / "profile.json")
        assert data.get("full_profile") == root, platform

def test_all_platform_form_profiles_have_core_contact_and_project_data():
    root = load(ROOT / "profile.json")
    for platform in ("indeed", "shine", "glassdoor", "timesjobs"):
        data = load(ROOT / "platforms" / platform / "profile.json")
        facts = data["form_profile"]["facts"]
        for key in ("email", "phone"):
            assert facts["contact"][key] == root["contact"][key], (platform, key)
        for key in ("city", "state", "country", "postal_code"):
            assert facts["contact"].get(key), (platform, key)
        assert {project["title"] for project in root["projects"]}.issubset(facts["project_experience"]), platform
