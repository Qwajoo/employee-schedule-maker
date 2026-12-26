-- Align shipsite_contact_messages with the owner-accounts contract:
-- id TEXT PRIMARY KEY ("msg_" + 16 hex), path TEXT, payload TEXT (JSON with
-- name, email, message and any other form field), created_at TEXT (ISO time).
-- The owner's Studio inbox reads the payload JSON, so rows without it never
-- reach the inbox. No database for this site existed when this migration was
-- written, but copy any pre-existing rows across so nothing is lost.
CREATE TABLE IF NOT EXISTS shipsite_contact_messages_v2 (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT
);
INSERT OR IGNORE INTO shipsite_contact_messages_v2 (id, path, payload, created_at)
  SELECT
    id,
    path,
    COALESCE(payload, json_object('name', '', 'email', email, 'message', message)),
    CASE
      WHEN typeof(created_at) = 'text' THEN created_at
      ELSE strftime('%Y-%m-%dT%H:%M:%fZ', created_at / 1000.0, 'unixepoch')
    END
  FROM shipsite_contact_messages;
DROP TABLE shipsite_contact_messages;
ALTER TABLE shipsite_contact_messages_v2 RENAME TO shipsite_contact_messages;
CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages(created_at);
