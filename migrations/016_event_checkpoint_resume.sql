-- Private staging only, apply once after 015. Original job payload stays immutable on resume.
ALTER TABLE event_application_tasks ADD COLUMN resume_lease TEXT;
ALTER TABLE event_application_tasks ADD COLUMN resume_url TEXT;
