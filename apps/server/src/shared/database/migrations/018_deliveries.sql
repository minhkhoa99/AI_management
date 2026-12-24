-- 018 deliveries (automation, part 2: sending what an agent wrote)
--
-- 1. delivery_actions: how to send (DELIVERY_ACTION_KINDS). Secrets are encrypted one by one in
--    secrets_json. An action with history is archived, never deleted.
-- 2. deliveries: one item of one run (DELIVERY_STATUSES). rendered_json is the frozen message
--    (host and secrets are read when it is sent). The unique index is the duplicate guard: an
--    item holds its key from the moment it may be sent. History outlives the task and schedule.
-- 3. schedules / schedule_runs: what a schedule sends, copied to each run when it starts.
--    settled_at: the run decided what to send; that happens once.
-- 4. tasks.is_trial: "Chạy thử", nobody approves anything and nothing is sent.

CREATE TABLE delivery_actions (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('http', 'email', 'command')),
  config_json        TEXT NOT NULL CHECK (json_valid(config_json)),
  fields_json        TEXT NOT NULL CHECK (json_valid(fields_json)),
  dedupe_fields_json TEXT NOT NULL CHECK (json_valid(dedupe_fields_json)),
  secrets_json       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(secrets_json)),
  archived_at        TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE deliveries (
  id            TEXT    PRIMARY KEY,
  action_id     TEXT    NOT NULL REFERENCES delivery_actions (id) ON DELETE RESTRICT,
  run_id        TEXT    REFERENCES schedule_runs (id) ON DELETE SET NULL,
  position      INTEGER NOT NULL CHECK (position >= 0),
  fields_json   TEXT    NOT NULL CHECK (json_valid(fields_json)),
  files_json    TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(files_json)),
  rendered_json TEXT    NOT NULL CHECK (json_valid(rendered_json)),
  dedupe_key    TEXT    NOT NULL,
  status        TEXT    NOT NULL
                CHECK (status IN ('draft', 'pending', 'sending', 'sent', 'unknown', 'failed', 'skipped', 'trial')),
  attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  retry_after   TEXT,
  detail        TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at       TEXT
);
CREATE UNIQUE INDEX uq_deliveries_key ON deliveries (action_id, dedupe_key)
  WHERE status IN ('pending', 'sending', 'sent', 'unknown');
CREATE INDEX idx_deliveries_run ON deliveries (run_id, position);
CREATE INDEX idx_deliveries_pending ON deliveries (created_at) WHERE status = 'pending';

ALTER TABLE schedules ADD COLUMN delivery_action_id TEXT REFERENCES delivery_actions (id);
ALTER TABLE schedules ADD COLUMN delivery_limit INTEGER CHECK (delivery_limit BETWEEN 1 AND 50);
ALTER TABLE schedule_runs ADD COLUMN is_trial INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1));
ALTER TABLE schedule_runs ADD COLUMN delivery_action_id TEXT REFERENCES delivery_actions (id);
ALTER TABLE schedule_runs ADD COLUMN delivery_limit INTEGER;
ALTER TABLE schedule_runs ADD COLUMN outbox_rejections INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schedule_runs ADD COLUMN settled_at TEXT;
ALTER TABLE tasks ADD COLUMN is_trial INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1));
