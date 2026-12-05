-- Apply only after reviewing and backing up D1. No existing table or row is modified.
CREATE TABLE IF NOT EXISTS provider_validation_runs (
  day_utc TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('github','apify','railway')),
  request_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('reserved','accepted','passed','failed','unknown')),
  http_status INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(day_utc,provider)
);
