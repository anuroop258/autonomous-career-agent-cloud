ALTER TABLE event_application_tasks ADD COLUMN last_verified_at INTEGER;
CREATE TABLE IF NOT EXISTS event_service_health (
 service TEXT PRIMARY KEY, state TEXT NOT NULL, detail TEXT NOT NULL, updated_at INTEGER NOT NULL
);
