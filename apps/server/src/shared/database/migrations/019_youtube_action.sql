-- 019 youtube action (automation, part 3)
--
-- delivery_actions is rebuilt to add 'youtube' to its kinds (runner: rebuildsTables), and gains
-- account_label: the channel the stored refresh token belongs to (null: not connected).
-- schedule_runs.outbox_opened: the outbox folder was emptied for this run; that happens once.

CREATE TABLE delivery_actions_rebuilt (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('http', 'email', 'command', 'youtube')),
  config_json        TEXT NOT NULL CHECK (json_valid(config_json)),
  fields_json        TEXT NOT NULL CHECK (json_valid(fields_json)),
  dedupe_fields_json TEXT NOT NULL CHECK (json_valid(dedupe_fields_json)),
  secrets_json       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(secrets_json)),
  archived_at        TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  account_label      TEXT
);
INSERT INTO delivery_actions_rebuilt
  (id, name, kind, config_json, fields_json, dedupe_fields_json, secrets_json, archived_at, created_at)
  SELECT id, name, kind, config_json, fields_json, dedupe_fields_json, secrets_json, archived_at, created_at
    FROM delivery_actions ORDER BY rowid;
DROP TABLE delivery_actions;
ALTER TABLE delivery_actions_rebuilt RENAME TO delivery_actions;

ALTER TABLE schedule_runs ADD COLUMN outbox_opened INTEGER NOT NULL DEFAULT 0
  CHECK (outbox_opened IN (0, 1));
