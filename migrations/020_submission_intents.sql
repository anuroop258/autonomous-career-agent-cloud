-- Additive safety ledger. No permission is enabled by migration.
CREATE TABLE IF NOT EXISTS event_submission_policy (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 daily_cap INTEGER NOT NULL CHECK(daily_cap BETWEEN 1 AND 5),
 updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO event_submission_policy VALUES(1,0,1,0);
CREATE TABLE IF NOT EXISTS event_submission_intents (
 task_id TEXT PRIMARY KEY REFERENCES event_application_tasks(task_id),
 job_key TEXT NOT NULL UNIQUE,
 posting_identity TEXT NOT NULL UNIQUE,
 attempt INTEGER NOT NULL,
 lease TEXT NOT NULL,
 permit TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('RESERVED','CONFIRMED','UNCERTAIN')),
 confirmation_kind TEXT,
 evidence_sha256 TEXT,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS event_submission_intents_day ON event_submission_intents(created_at);
