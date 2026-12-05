-- Additive dispatch outbox, not an application queue. No execution enabled by migration.
CREATE TABLE IF NOT EXISTS event_continuous_dispatch (
 dispatch_id TEXT PRIMARY KEY,
 state TEXT NOT NULL CHECK(state IN ('dispatching','accepted','running','invoking','finished','blocked')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 workflow_run_id TEXT, result TEXT
);
-- Blocked/ambiguous deliveries require explicit reconciliation, never automatic expiry.
CREATE UNIQUE INDEX IF NOT EXISTS event_continuous_single_dispatch ON event_continuous_dispatch((1))
 WHERE state IN ('dispatching','accepted','running','invoking','blocked');
CREATE INDEX IF NOT EXISTS event_continuous_dispatch_recent ON event_continuous_dispatch(created_at);
