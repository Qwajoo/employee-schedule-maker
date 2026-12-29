-- Rebuild shipsite_events to the platform events contract (TEXT id, occurred_at, sid, probe)
-- while preserving every existing row and its original props (history is never retagged).
PRAGMA defer_foreign_keys = true;

CREATE TABLE IF NOT EXISTS shipsite_events_next (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT,
  probe INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO shipsite_events_next (id, name, path, props, occurred_at, sid, probe, created_at)
SELECT
  CASE WHEN typeof(id) = 'integer' THEN 'legacy_' || CAST(id AS TEXT) ELSE CAST(id AS TEXT) END,
  name,
  path,
  props,
  strftime('%Y-%m-%dT%H:%M:%fZ', created_at / 1000.0, 'unixepoch'),
  NULL,
  0,
  created_at
FROM shipsite_events;

DROP TABLE shipsite_events;
ALTER TABLE shipsite_events_next RENAME TO shipsite_events;

CREATE INDEX IF NOT EXISTS idx_events_created ON shipsite_events (created_at);
CREATE INDEX IF NOT EXISTS idx_events_name_created ON shipsite_events (name, created_at);
