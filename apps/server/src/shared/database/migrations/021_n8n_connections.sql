-- 021 n8n connections (n8n flows, part 1)
--
-- n8n servers of the user (on this machine or n8n cloud). The API key is encrypted by the secret
-- vault; key_hint keeps its last 4 characters for display. Flows stay on n8n and are never copied.

CREATE TABLE n8n_connections (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  base_url      TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  key_hint      TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
