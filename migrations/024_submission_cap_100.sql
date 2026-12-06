-- Widen only the owner policy limit. Preserve its enabled state and timestamp.
-- Applications, receipts, attempts and one-use submission intents are untouched.
CREATE TABLE event_submission_policy_cap100 (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 daily_cap INTEGER NOT NULL CHECK(daily_cap BETWEEN 1 AND 100),
 updated_at INTEGER NOT NULL
);
INSERT INTO event_submission_policy_cap100 SELECT singleton,enabled,daily_cap,updated_at FROM event_submission_policy;
DROP TABLE event_submission_policy;
ALTER TABLE event_submission_policy_cap100 RENAME TO event_submission_policy;
