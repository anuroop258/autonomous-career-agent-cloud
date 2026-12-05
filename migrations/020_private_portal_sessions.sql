-- Additive private session store. Browser state is encrypted by the runner before transport.
CREATE TABLE IF NOT EXISTS private_portal_sessions (
 portal TEXT PRIMARY KEY, revision TEXT NOT NULL, ciphertext TEXT NOT NULL, updated_at INTEGER NOT NULL
);
