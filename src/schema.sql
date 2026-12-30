CREATE TABLE IF NOT EXISTS pec_authors (id TEXT PRIMARY KEY, name TEXT NOT NULL, bio TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS pec_articles (
    id TEXT PRIMARY KEY, slug TEXT UNIQUE, locked_slug TEXT UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('draft','scheduled','published')),
    draft TEXT NOT NULL, live TEXT, public_text TEXT, published_at TEXT, updated_at TEXT,
    edited_at TEXT NOT NULL, scheduled_at TEXT, confirmed INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1, change_id TEXT
  );

CREATE INDEX IF NOT EXISTS pec_timeline ON pec_articles(status, published_at DESC, id);

CREATE INDEX IF NOT EXISTS pec_schedule ON pec_articles(status, confirmed, scheduled_at);

CREATE TABLE IF NOT EXISTS pec_versions (
    id TEXT PRIMARY KEY, article_id TEXT NOT NULL, document TEXT NOT NULL, created_at TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS pec_history ON pec_versions(article_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pec_home (id INTEGER PRIMARY KEY CHECK (id=1), lead TEXT, picks TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, at TEXT NOT NULL, event TEXT NOT NULL, article_id TEXT);
