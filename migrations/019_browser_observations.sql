-- Optional owner-only browser evidence; independent of application execution.
CREATE TABLE IF NOT EXISTS browser_observations (
 task_id TEXT NOT NULL, attempt INTEGER NOT NULL, sequence INTEGER NOT NULL,
 received_at INTEGER NOT NULL, terminal INTEGER NOT NULL CHECK(terminal IN (0,1)),
 ciphertext TEXT NOT NULL, PRIMARY KEY(task_id,attempt)
);
CREATE INDEX IF NOT EXISTS browser_observations_recent ON browser_observations(received_at DESC);
