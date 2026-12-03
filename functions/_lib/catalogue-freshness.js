// Discovery time is not posting time or proof of an open vacancy.
export const RECENT_JOB_WHERE = `
  datetime(discovered_at) BETWEEN datetime('now', '-7 days') AND datetime('now')
  AND lower(trim(coalesce(status, ''))) NOT IN (
    'expired', 'job_expired', 'job_unavailable', 'closed', 'job_closed',
    'removed', 'job_removed', 'not_accepting_applications', 'no_longer_available'
  )
  -- A date-shaped Naukri identifier is a conservative stale/repost signal,
  -- not an independently confirmed publication date.
  AND NOT (
    lower(url) LIKE 'https://www.naukri.com/job-listings-%'
    AND substr(url, -13, 1) = '-'
    AND substr(url, -12) NOT GLOB '*[^0-9]*'
    AND coalesce(date('20' || substr(url,-8,2) || '-' || substr(url,-10,2) || '-' || substr(url,-12,2)) < date('now', '-7 days'), 0)
  )
  AND trim(coalesce(url, '')) <> ''
  AND length(trim(coalesce(description, ''))) >= 100
`;
