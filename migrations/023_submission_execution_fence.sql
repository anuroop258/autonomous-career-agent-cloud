-- Durable one-use final-action fence. Existing event states stay compatible.
-- A confirmed intent is the authoritative application receipt, independent of
-- whether the runner can persist its final encrypted snapshot.
ALTER TABLE event_submission_intents ADD COLUMN armed_at INTEGER;
CREATE TRIGGER IF NOT EXISTS event_submission_no_restart
BEFORE UPDATE OF state ON event_application_tasks
WHEN NEW.state='QUEUED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=OLD.task_id)
BEGIN SELECT RAISE(ABORT,'submission intent requires reconciliation; no restart'); END;
CREATE TRIGGER IF NOT EXISTS event_submission_terminal
AFTER UPDATE OF state,outcome ON event_application_tasks
WHEN NEW.state<>'CLAIMED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=NEW.task_id AND state='CONFIRMED')
AND (NEW.state<>'BLOCKED' OR coalesce(NEW.outcome,'')<>'SUBMITTED' OR NEW.stop_requested<>1)
BEGIN UPDATE event_application_tasks SET state='BLOCKED',outcome='SUBMITTED',stop_requested=1 WHERE task_id=NEW.task_id; END;
CREATE TRIGGER IF NOT EXISTS event_submission_uncertain
AFTER UPDATE OF state,outcome ON event_application_tasks
WHEN NEW.state<>'CLAIMED' AND EXISTS(SELECT 1 FROM event_submission_intents WHERE task_id=NEW.task_id AND state IN ('RESERVED','UNCERTAIN'))
AND (NEW.state<>'UNKNOWN_OUTCOME' OR coalesce(NEW.outcome,'')<>'SUBMISSION_UNCERTAIN')
BEGIN UPDATE event_application_tasks SET state='UNKNOWN_OUTCOME',outcome='SUBMISSION_UNCERTAIN',stop_requested=1 WHERE task_id=NEW.task_id; END;
