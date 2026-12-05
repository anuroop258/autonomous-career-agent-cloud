-- Apply once after 014, private staging only. Never changes legacy tasks.
ALTER TABLE event_application_tasks ADD COLUMN retry_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_application_tasks ADD COLUMN launch_started INTEGER NOT NULL DEFAULT 0;
CREATE TABLE event_attempt_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, attempt INTEGER NOT NULL,
 state TEXT NOT NULL, outcome TEXT, recorded_at INTEGER NOT NULL
);
CREATE TRIGGER event_attempt_transitions AFTER UPDATE OF state,outcome ON event_application_tasks
WHEN OLD.state != NEW.state OR OLD.outcome IS NOT NEW.outcome
BEGIN
 INSERT INTO event_attempt_history(task_id,attempt,state,outcome,recorded_at)
 VALUES(NEW.task_id,NEW.attempt,NEW.state,NEW.outcome,NEW.updated_at);
END;
