import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def test_rolling_catalogue_window_and_status():
    source = (ROOT / "functions/_lib/catalogue-freshness.js").read_text()
    where = source.split("RECENT_JOB_WHERE = `", 1)[1].split("`;", 1)[0]
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE jobs (id INTEGER, discovered_at TEXT, status TEXT, url TEXT, description TEXT)")
    fixtures = [(1, "-1 day", "discovered", "https://example.com/1", "x"*120),
                (2, "-31 days", "discovered", "https://example.com/2", "x"*120),
                (3, "-1 day", "job_unavailable", "https://example.com/3", "x"*120),
                (4, "+1 day", "discovered", "https://example.com/4", "x"*120),
                (5, "-1 day", "discovered", "", "x"*120),
                (6, "-1 day", "discovered", "https://example.com/6", "short"),
                (7, "-8 days", "discovered", "https://example.com/7", "x"*120)]
    for row in fixtures:
        db.execute("INSERT INTO jobs VALUES (?, datetime('now', ?), ?, ?, ?)", row)
    db.execute("INSERT INTO jobs VALUES (8, 'invalid', 'discovered', 'https://example.com/8', ?)", ("x"*120,))
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    for ident, days in [(9, 2), (10, 90)]:
        suffix = (now - timedelta(days=days)).strftime("%d%m%y") + "123456"
        db.execute("INSERT INTO jobs VALUES (?, datetime('now','-1 day'), 'discovered', ?, ?)",
                   (ident, "https://www.naukri.com/job-listings-example-" + suffix, "x"*120))
    assert db.execute("SELECT id FROM jobs WHERE " + where).fetchall() == [(1,), (9,)]
    assert db.execute("SELECT count(*) FROM jobs").fetchone()[0] == 10
