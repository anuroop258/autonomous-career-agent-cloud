-- Add a scope to the existing outbox; no task queue replacement, no execution enabled.
ALTER TABLE event_continuous_dispatch ADD COLUMN scope TEXT NOT NULL DEFAULT 'continuous' CHECK(scope IN ('continuous','manual'));
ALTER TABLE event_continuous_dispatch ADD COLUMN task_id TEXT;
