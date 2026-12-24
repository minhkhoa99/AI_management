-- 017 schedules (automation, part 1)
--
-- 1. schedules: when to create a task, and the task to create (template_json is a
--    CreateTaskRequest; the workflow and agent it names are checked again at every run).
-- 2. schedule_runs: one row per created task. An occurrence (due_at) runs at most once; "Chạy
--    ngay" is not an occurrence. The run outlives its task.
-- 3. tasks.review_policy / output_step_id: how a scheduled task ends (TASK_REVIEW_POLICIES) and
--    the step a rejected result goes back to (no FK, like handoff_task_id). sensitive_declined:
--    an unattended task already had sensitive work declined on its current step.
-- 4. approvals is rebuilt to add 'final_review' to its kinds (runner: rebuildsTables).

CREATE TABLE schedules (
  id             TEXT    PRIMARY KEY,
  department_id  TEXT    NOT NULL REFERENCES departments (id) ON DELETE RESTRICT,
  enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  timing_json    TEXT    NOT NULL CHECK (json_valid(timing_json)),
  anchor_at      TEXT    NOT NULL,
  template_json  TEXT    NOT NULL CHECK (json_valid(template_json)),
  review_policy  TEXT    NOT NULL CHECK (review_policy IN ('final_review', 'unattended')),
  output_step_id TEXT,
  next_due_at    TEXT,
  problem        TEXT,
  retry_after    TEXT,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- a schedule that is off has no next occurrence.
  CHECK ((enabled = 1) = (next_due_at IS NOT NULL))
);
CREATE INDEX idx_schedules_due ON schedules (next_due_at);

CREATE TABLE schedule_runs (
  id           TEXT PRIMARY KEY,
  schedule_id  TEXT NOT NULL REFERENCES schedules (id) ON DELETE CASCADE,
  task_id      TEXT REFERENCES tasks (id) ON DELETE SET NULL,
  run_trigger  TEXT NOT NULL CHECK (run_trigger IN ('scheduled', 'catch_up', 'manual')),
  due_at       TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX uq_schedule_runs_occurrence ON schedule_runs (schedule_id, due_at)
  WHERE run_trigger <> 'manual';
CREATE INDEX idx_schedule_runs_schedule ON schedule_runs (schedule_id, created_at DESC);
CREATE INDEX idx_schedule_runs_task ON schedule_runs (task_id);

ALTER TABLE tasks ADD COLUMN review_policy TEXT
  CHECK (review_policy IN ('final_review', 'unattended'));
ALTER TABLE tasks ADD COLUMN output_step_id TEXT;
ALTER TABLE tasks ADD COLUMN sensitive_declined INTEGER NOT NULL DEFAULT 0
  CHECK (sensitive_declined IN (0, 1));

CREATE TABLE approvals_rebuilt (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  summary       TEXT NOT NULL,
  detail_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_at    TEXT,
  kind          TEXT NOT NULL DEFAULT 'step_gate'
                CHECK (kind IN ('step_gate', 'sensitive_action', 'final_review')),
  created_at    TEXT,
  decision_note TEXT
);
INSERT INTO approvals_rebuilt
  (id, task_id, summary, detail_json, status, decided_at, kind, created_at, decision_note)
  SELECT id, task_id, summary, detail_json, status, decided_at, kind, created_at, decision_note
  FROM approvals;
DROP TABLE approvals;
ALTER TABLE approvals_rebuilt RENAME TO approvals;
CREATE INDEX idx_approvals_status ON approvals (status);
CREATE INDEX idx_approvals_task ON approvals (task_id);
