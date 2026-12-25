-- 020 automation roles: 'automation', 'marketer' and 'video_producer' join AGENT_ROLES and
-- STEP_OWNERS (packages/contracts). Both tables are rebuilt to widen their CHECK (runner:
-- rebuildsTables).

CREATE TABLE agents_rebuilt (
  id             TEXT    PRIMARY KEY,
  name           TEXT    NOT NULL,
  role           TEXT    NOT NULL
                         CHECK (role IN ('manager', 'pm', 'dev', 'qc', 'designer', 'writer', 'analyst', 'support', 'automation', 'marketer', 'video_producer')),
  provider       TEXT    NOT NULL CHECK (provider IN ('claude_code', 'codex', 'antigravity', 'custom_api')),
  connection_id  TEXT    REFERENCES provider_connections (id) ON DELETE RESTRICT,
  model          TEXT,
  access_level   TEXT    NOT NULL DEFAULT 'read_only'
                         CHECK (access_level IN ('read_only', 'edit_workspace')),
  network_access INTEGER NOT NULL DEFAULT 0 CHECK (network_access IN (0, 1)),
  enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  CHECK (provider <> 'custom_api' OR connection_id IS NOT NULL)
);
INSERT INTO agents_rebuilt
  (id, name, role, provider, connection_id, model, access_level, network_access, enabled)
  SELECT id, name, role, provider, connection_id, model, access_level, network_access, enabled
  FROM agents;
DROP TABLE agents;
ALTER TABLE agents_rebuilt RENAME TO agents;
CREATE INDEX idx_agents_connection ON agents (connection_id);

CREATE TABLE workflow_steps_rebuilt (
  id                    TEXT    PRIMARY KEY,
  workflow_id           TEXT    NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  position              INTEGER NOT NULL CHECK (position >= 0),
  name                  TEXT    NOT NULL,
  owner_role            TEXT    NOT NULL
                                CHECK (owner_role IN ('manager', 'pm', 'dev', 'qc', 'designer', 'writer', 'analyst', 'support', 'automation', 'marketer', 'video_producer', 'user', 'department')),
  gate                  TEXT    NOT NULL
                                CHECK (gate IN ('auto', 'tests_pass', 'qc_pass', 'lead_approval', 'user_approval')),
  on_fail               TEXT    NOT NULL CHECK (on_fail IN ('retry', 'return_to_step', 'stop')),
  fail_target_step_id   TEXT    REFERENCES workflow_steps (id),
  max_retries           INTEGER NOT NULL DEFAULT 0 CHECK (max_retries >= 0),
  required_output       TEXT,
  handoff_department_id TEXT    REFERENCES departments (id),
  UNIQUE (workflow_id, position),
  -- return_to_step needs a target step; every other action must not have one.
  CHECK ((on_fail = 'return_to_step') = (fail_target_step_id IS NOT NULL)),
  -- retry allows 1 to 5 retries (STEP_RETRY_LIMITS).
  CHECK (on_fail <> 'retry' OR max_retries BETWEEN 1 AND 5),
  -- the user only approves.
  CHECK (owner_role <> 'user' OR gate = 'user_approval'),
  -- a handoff step names its target department; no other step does.
  CHECK ((owner_role = 'department') = (handoff_department_id IS NOT NULL)),
  -- the other department's verdict is the gate: automatic, never retried in place.
  CHECK (owner_role <> 'department' OR (gate = 'auto' AND on_fail <> 'retry'))
);
INSERT INTO workflow_steps_rebuilt
  (id, workflow_id, position, name, owner_role, gate, on_fail, fail_target_step_id, max_retries, required_output, handoff_department_id)
  SELECT id, workflow_id, position, name, owner_role, gate, on_fail, fail_target_step_id, max_retries, required_output, handoff_department_id
  FROM workflow_steps;
DROP TABLE workflow_steps;
ALTER TABLE workflow_steps_rebuilt RENAME TO workflow_steps;
