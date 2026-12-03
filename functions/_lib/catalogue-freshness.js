// Discovery time is not posting time or proof of an open vacancy.
export const RECENT_JOB_WHERE = `
  datetime(discovered_at) BETWEEN datetime('now', '-7 days') AND datetime('now')
  AND lower(trim(coalesce(status, ''))) NOT IN (
    'expired', 'job_expired', 'job_unavailable', 'closed', 'job_closed',
    'removed', 'job_removed', 'not_accepting_applications', 'no_longer_available'
  )
  AND trim(coalesce(url, '')) <> ''
  AND length(trim(coalesce(description, ''))) >= 100
`;
