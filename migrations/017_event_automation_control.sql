-- Apply once after 016. Existing manual tasks keep their behavior.
CREATE TABLE IF NOT EXISTS event_automation_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO event_automation_control VALUES(1,0,0);
ALTER TABLE event_application_tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','continuous'));
