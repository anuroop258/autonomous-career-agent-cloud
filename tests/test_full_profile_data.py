"""Validate the locally supplied private profile without embedding its identity."""
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

def load_profile():
    path = ROOT / "profile.json"
    if not path.is_file():
        pytest.skip("Private local profile not configured")
    return json.loads(path.read_text(encoding="utf-8"))

def test_full_profile_contains_core_identity_contact_education():
    profile = load_profile()
    for field in ("full_name", "display_name"):
        assert profile["candidate"].get(field)
    for field in ("email", "phone"):
        assert profile["contact"].get(field)
    for field in ("college", "branch", "graduation_year"):
        assert profile["education_details"].get(field)

def test_full_profile_has_project_and_skill_coverage():
    profile = load_profile()
    assert profile["projects"]
    assert all(project.get("title") for project in profile["projects"])
    assert profile["skills"]

def test_full_profile_is_truthful_about_professional_experience_and_certifications():
    profile = load_profile()
    assert profile["candidate"]["professional_experience_years"] >= 0
    assert isinstance(profile["professional_experience"], list)
    assert isinstance(profile["internships"], list)
    assert isinstance(profile["certifications"], list)

def test_all_platform_profiles_receive_full_profile_context():
    master = load_profile()
    for platform in ("indeed", "shine", "glassdoor", "timesjobs", "linkedin"):
        path = ROOT / "platforms" / platform / "profile.json"
        if not path.is_file():
            pytest.skip("Private platform profiles not configured")
        data = json.loads(path.read_text(encoding="utf-8"))
        assert data["full_profile"]["candidate"]["full_name"] == master["candidate"]["full_name"]
        assert data["full_profile"]["contact"]["email"] == master["contact"]["email"]
        if "form_profile" in data:
            assert data["form_profile"]["full_profile_context"]["projects"][0]["title"] == master["projects"][0]["title"]
