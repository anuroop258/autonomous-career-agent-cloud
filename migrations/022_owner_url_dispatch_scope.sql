-- Add a scope to the existing outbox; no task queue replacement, no execution enabled.
ALTER TABLE event_continuous_dispatch ADD COLUMN scope TEXT NOT NULL DEFAULT 'continuous' CHECK(scope IN ('continuous','manual'));
ALTER TABLE event_continuous_dispatch ADD COLUMN task_id TEXT;
CREATE TABLE IF NOT EXISTS visible_fill_requests (workspace_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL);
