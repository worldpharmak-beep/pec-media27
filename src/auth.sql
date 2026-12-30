CREATE TABLE IF NOT EXISTS publisher_sessions (token TEXT PRIMARY KEY, generation TEXT NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS publisher_session_expiry ON publisher_sessions(expires);
CREATE TABLE IF NOT EXISTS login_throttle (bucket TEXT PRIMARY KEY, started INTEGER NOT NULL, attempts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS media_files (id TEXT PRIMARY KEY, size INTEGER NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS pec_translations (
  article_id TEXT NOT NULL,
  language TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  strings TEXT NOT NULL,
  PRIMARY KEY (article_id, language)
);
CREATE TABLE IF NOT EXISTS contact_messages (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, reply_to TEXT NOT NULL, message TEXT NOT NULL);
