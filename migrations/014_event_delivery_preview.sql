-- Additive staging schema; never modifies existing dashboard or task tables.
CREATE TABLE IF NOT EXISTS event_application_tasks (
 task_id TEXT PRIMARY KEY, job_key TEXT NOT NULL UNIQUE,
 payload TEXT NOT NULL, payload_hash TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('QUEUED','CLAIMED','DRY_RUN_READY','ACTION_REQUIRED','BLOCKED','UNKNOWN_OUTCOME','CANCELLED')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 attempt INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER,
 outcome TEXT, stop_requested INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS event_application_single_worker ON event_application_tasks(state) WHERE state='CLAIMED';
CREATE INDEX IF NOT EXISTS event_application_queue ON event_application_tasks(state,created_at);
CREATE TABLE IF NOT EXISTS event_application_receipts (
 source TEXT NOT NULL, event_id TEXT NOT NULL, job_key TEXT NOT NULL,
 payload_hash TEXT NOT NULL, PRIMARY KEY(source,event_id),
 FOREIGN KEY(job_key) REFERENCES event_application_tasks(job_key)
);
