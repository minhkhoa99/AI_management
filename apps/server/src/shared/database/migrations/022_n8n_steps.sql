-- 022 n8n steps (n8n flows, part 2: work a flow hands to a department or to an AI)
--
-- 1. n8n_steps: what to do and who does it (runner_json: a task template, or an engine). A flow
--    only names the step. department_id repeats the template's, so the department is kept.
--    problem/retry_after: the last piece of work could not start.
-- 2. n8n_flow_permissions: flows whose waiting runs are read. No row: not allowed.
-- 3. n8n_step_requests: one row per wait of one run (N8N_REQUEST_STATUSES). resume_url_encrypted
--    is a secret (it carries n8n's signature). outcome_json is the exact body n8n gets.
--    sent_at is written before the network is touched: a run that no longer waits then has it.
--    run_after: not before this time. started_at counts the work of a day.
--    outbox_*: the folder of the department's agent, as in schedule_runs.

CREATE TABLE n8n_steps (
  id            TEXT    PRIMARY KEY,
  name          TEXT    NOT NULL,
  instructions  TEXT    NOT NULL,
  result_json   TEXT    NOT NULL CHECK (json_valid(result_json)),
  review_policy TEXT    NOT NULL CHECK (review_policy IN ('final_review', 'unattended')),
  daily_limit   INTEGER NOT NULL CHECK (daily_limit > 0),
  runner_json   TEXT    NOT NULL CHECK (json_valid(runner_json)),
  department_id TEXT    REFERENCES departments (id) ON DELETE RESTRICT,
  problem       TEXT,
  retry_after   TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE n8n_flow_permissions (
  connection_id TEXT NOT NULL REFERENCES n8n_connections (id) ON DELETE CASCADE,
  flow_id       TEXT NOT NULL,
  PRIMARY KEY (connection_id, flow_id)
);

CREATE TABLE n8n_step_requests (
  id                   TEXT    PRIMARY KEY,
  connection_id        TEXT    NOT NULL REFERENCES n8n_connections (id) ON DELETE CASCADE,
  flow_id              TEXT    NOT NULL,
  execution_id         TEXT    NOT NULL,
  wait_node            TEXT    NOT NULL,
  wait_round           INTEGER NOT NULL CHECK (wait_round >= 0),
  step_id              TEXT    REFERENCES n8n_steps (id) ON DELETE SET NULL,
  step_name            TEXT    NOT NULL,
  resume_url_encrypted TEXT,
  input_text           TEXT    NOT NULL DEFAULT '',
  status               TEXT    NOT NULL
                       CHECK (status IN ('received', 'working', 'waiting_approval', 'returning', 'returned', 'abandoned')),
  outcome_json         TEXT    CHECK (json_valid(outcome_json)),
  problem              TEXT,
  feedback             TEXT,
  task_id              TEXT    REFERENCES tasks (id) ON DELETE SET NULL,
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  run_after            TEXT,
  started_at           TEXT,
  sent_at              TEXT,
  outbox_opened        INTEGER NOT NULL DEFAULT 0 CHECK (outbox_opened IN (0, 1)),
  outbox_rejections    INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (connection_id, execution_id, wait_node, wait_round)
);
CREATE INDEX idx_n8n_step_requests_open ON n8n_step_requests (status, created_at)
  WHERE status NOT IN ('returned', 'abandoned');
CREATE INDEX idx_n8n_step_requests_flow ON n8n_step_requests (connection_id, flow_id, created_at DESC);
CREATE INDEX idx_n8n_step_requests_step ON n8n_step_requests (step_id, started_at);
CREATE INDEX idx_n8n_step_requests_task ON n8n_step_requests (task_id);
