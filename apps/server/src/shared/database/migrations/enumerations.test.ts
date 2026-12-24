import type { DatabaseSync } from 'node:sqlite';
import {
  ACCESS_LEVELS,
  APPROVAL_KINDS,
  APPROVAL_STATUSES,
  DELEGATION_REASONS,
  DELIVERY_ACTION_KINDS,
  DELIVERY_STATUSES,
  KNOWLEDGE_LESSON_SOURCES,
  LINE_COMMENT_STATUSES,
  SCHEDULE_RUN_TRIGGERS,
  SKILL_SOURCE_KINDS,
  AGENT_ROLES,
  AGENT_PROVIDERS,
  API_FORMATS,
  LOCAL_ENGINES,
  STEP_FAILURE_ACTIONS,
  STEP_GATES,
  STEP_OWNERS,
  STEP_RETRY_LIMITS,
  TASK_PRIORITIES,
  TASK_REVIEW_POLICIES,
  TASK_STATUSES,
  TEAM_MODES,
} from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPendingMigrations } from '../migration-runner';
import { IN_MEMORY_DATABASE_LOCATION, openSqliteDatabase } from '../sqlite-connection';
import { ALL_MIGRATIONS } from './index';

type SqlValue = string | number | null;

interface EnumeratedColumn {
  table: string;
  column: string;
  contractValues: readonly SqlValue[];
  invalidValue: SqlValue;
  /** Inserts one row whose `column` is `value`; every other column gets a valid value. */
  insertRowWith: (database: DatabaseSync, value: SqlValue, rowId: string) => void;
}

function seedParentRows(database: DatabaseSync): void {
  database.exec(`
    INSERT INTO departments (id, name, color) VALUES ('dept', 'Dev', '#3B82F6');
    INSERT INTO provider_connections (id, name, format, base_url) VALUES ('conn', 'Local', 'openai', 'http://127.0.0.1:1234');
    INSERT INTO workflows (id, department_id, name) VALUES ('flow', 'dept', 'Default');
    INSERT INTO tasks (id, department_id, title, priority) VALUES ('task', 'dept', 'T', 2);
    INSERT INTO checkpoints (id, task_id, sha, message) VALUES ('cp', 'task', 'abc', 'm');
    INSERT INTO schedules (id, department_id, timing_json, anchor_at, template_json, review_policy, next_due_at)
      VALUES ('schedule', 'dept', '{}', '2026-12-24', '{}', 'unattended', '2026-12-25');
    INSERT INTO delivery_actions (id, name, kind, config_json, fields_json, dedupe_fields_json)
      VALUES ('action', 'A', 'http', '{}', '[]', '[]');
  `);
}

const ENUMERATED_COLUMNS: EnumeratedColumn[] = [
  {
    table: 'departments',
    column: 'team_mode',
    contractValues: TEAM_MODES,
    invalidValue: 'solo',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare("INSERT INTO departments (id, name, color, team_mode) VALUES (?, ?, '#000', ?)")
        .run(rowId, rowId, value),
  },
  {
    table: 'agents',
    column: 'provider',
    contractValues: AGENT_PROVIDERS,
    invalidValue: 'custom',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO agents (id, name, role, provider, connection_id) VALUES (?, 'A', 'dev', ?, 'conn')",
        )
        .run(rowId, value),
  },
  {
    table: 'agents',
    column: 'role',
    contractValues: AGENT_ROLES,
    invalidValue: 'Manager',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare("INSERT INTO agents (id, name, role, provider) VALUES (?, 'A', ?, 'codex')")
        .run(rowId, value),
  },
  {
    table: 'agents',
    column: 'access_level',
    contractValues: ACCESS_LEVELS,
    invalidValue: 'admin',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO agents (id, name, role, provider, access_level) VALUES (?, 'A', 'dev', 'codex', ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'agents',
    column: 'network_access',
    contractValues: [0, 1],
    invalidValue: 2,
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO agents (id, name, role, provider, network_access) VALUES (?, 'A', 'dev', 'codex', ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'provider_connections',
    column: 'format',
    contractValues: API_FORMATS,
    invalidValue: 'gemini',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO provider_connections (id, name, format, base_url) VALUES (?, 'C', ?, 'http://x')",
        )
        .run(rowId, value),
  },
  {
    table: 'local_engine_settings',
    column: 'engine',
    contractValues: LOCAL_ENGINES,
    invalidValue: 'gemini_cli',
    insertRowWith: (database, value) => {
      // Rows for every engine are seeded by migration 004: re-insert after removing the seed.
      database.prepare('DELETE FROM local_engine_settings WHERE engine = ?').run(value);
      database.prepare('INSERT INTO local_engine_settings (engine) VALUES (?)').run(value);
    },
  },
  {
    table: 'tasks',
    column: 'priority',
    contractValues: TASK_PRIORITIES,
    invalidValue: 4,
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO tasks (id, department_id, title, priority) VALUES (?, 'dept', 'T', ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'tasks',
    column: 'status',
    contractValues: TASK_STATUSES,
    invalidValue: 'done',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO tasks (id, department_id, title, priority, status) VALUES (?, 'dept', 'T', 2, ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'workflow_steps',
    column: 'gate',
    contractValues: STEP_GATES,
    invalidValue: 'manual',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail) VALUES (?, 'flow', ?, 'S', 'dev', ?, 'stop')",
        )
        .run(rowId, nextStepPosition(), value),
  },
  {
    table: 'approvals',
    column: 'kind',
    contractValues: APPROVAL_KINDS,
    invalidValue: 'budget',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare("INSERT INTO approvals (id, task_id, summary, kind) VALUES (?, 'task', 'S', ?)")
        .run(rowId, value),
  },
  {
    table: 'approvals',
    column: 'status',
    contractValues: APPROVAL_STATUSES,
    invalidValue: 'maybe',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare("INSERT INTO approvals (id, task_id, summary, status) VALUES (?, 'task', 'S', ?)")
        .run(rowId, value),
  },
  {
    table: 'department_skills',
    column: 'source_kind',
    contractValues: SKILL_SOURCE_KINDS,
    invalidValue: 'npm',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO department_skills (id, department_id, name, source_kind) VALUES (?, 'dept', ?, ?)",
        )
        .run(rowId, `skill-${rowId}`, value),
  },
  {
    table: 'line_comments',
    column: 'status',
    contractValues: LINE_COMMENT_STATUSES,
    invalidValue: 'done',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO line_comments (id, checkpoint_id, file_path, line, body, status) VALUES (?, 'cp', 'a.ts', 1, 'x', ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'task_delegations',
    column: 'reason',
    contractValues: DELEGATION_REASONS,
    invalidValue: 'random',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare("INSERT INTO task_delegations (id, task_id, reason) VALUES (?, 'task', ?)")
        .run(rowId, value),
  },
  {
    table: 'workflow_steps',
    column: 'owner_role',
    contractValues: STEP_OWNERS,
    invalidValue: 'Bạn',
    insertRowWith: (database, value, rowId) => {
      // A handoff step needs a target department and the automatic gate.
      const isHandoff = value === 'department';
      database
        .prepare(
          "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail, handoff_department_id) VALUES (?, 'flow', ?, 'S', ?, ?, 'stop', ?)",
        )
        .run(
          rowId,
          nextStepPosition(),
          value,
          isHandoff ? 'auto' : 'user_approval',
          isHandoff ? 'dept' : null,
        );
    },
  },
  {
    table: 'workflow_steps',
    column: 'on_fail',
    contractValues: STEP_FAILURE_ACTIONS,
    invalidValue: 'ignore',
    insertRowWith: (database, value, rowId) => {
      // Satisfy the combined CHECKs so only the enumeration itself is under test.
      const targetStepId = value === 'return_to_step' ? insertStopStep(database) : null;
      const maxRetries = value === 'retry' ? STEP_RETRY_LIMITS.min : 0;
      database
        .prepare(
          "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail, fail_target_step_id, max_retries) VALUES (?, 'flow', ?, 'S', 'dev', 'auto', ?, ?, ?)",
        )
        .run(rowId, nextStepPosition(), value, targetStepId, maxRetries);
    },
  },
  {
    table: 'knowledge_lessons',
    column: 'source',
    contractValues: KNOWLEDGE_LESSON_SOURCES,
    invalidValue: 'chat',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO knowledge_lessons (id, project_key, source, body, body_hash) VALUES (?, 'repo', ?, 'b', ?)",
        )
        .run(rowId, value, rowId),
  },
  {
    table: 'tasks',
    column: 'review_policy',
    contractValues: TASK_REVIEW_POLICIES,
    invalidValue: 'never',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO tasks (id, department_id, title, priority, review_policy) VALUES (?, 'dept', 'T', 2, ?)",
        )
        .run(rowId, value),
  },
  {
    table: 'schedules',
    column: 'review_policy',
    contractValues: TASK_REVIEW_POLICIES,
    invalidValue: 'never',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO schedules (id, department_id, timing_json, anchor_at, template_json, review_policy, next_due_at) VALUES (?, 'dept', '{}', 'x', '{}', ?, 'x')",
        )
        .run(rowId, value),
  },
  {
    table: 'schedule_runs',
    column: 'run_trigger',
    contractValues: SCHEDULE_RUN_TRIGGERS,
    invalidValue: 'retry',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO schedule_runs (id, schedule_id, run_trigger, due_at) VALUES (?, 'schedule', ?, ?)",
        )
        .run(rowId, value, rowId),
  },
  {
    table: 'delivery_actions',
    column: 'kind',
    contractValues: DELIVERY_ACTION_KINDS,
    invalidValue: 'fax',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO delivery_actions (id, name, kind, config_json, fields_json, dedupe_fields_json) VALUES (?, 'A', ?, '{}', '[]', '[]')",
        )
        .run(rowId, value),
  },
  {
    table: 'deliveries',
    column: 'status',
    contractValues: DELIVERY_STATUSES,
    invalidValue: 'lost',
    insertRowWith: (database, value, rowId) =>
      database
        .prepare(
          "INSERT INTO deliveries (id, action_id, position, fields_json, rendered_json, dedupe_key, status) VALUES (?, 'action', 0, '{}', '{}', ?, ?)",
        )
        .run(rowId, rowId, value),
  },
];

let stepPositionCounter = 0;
function nextStepPosition(): number {
  stepPositionCounter += 1;
  return stepPositionCounter;
}

function insertStopStep(database: DatabaseSync): string {
  const stepId = `target-${nextStepPosition()}`;
  database
    .prepare(
      "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail) VALUES (?, 'flow', ?, 'Target', 'dev', 'auto', 'stop')",
    )
    .run(stepId, nextStepPosition());
  return stepId;
}

/** Values listed in `CHECK (<column> IN (...))` of the table's stored CREATE statement. */
function readCheckedValues(database: DatabaseSync, table: string, column: string): SqlValue[] {
  const row = database
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql: string } | undefined;
  const checkPattern = new RegExp(`CHECK \\(${column} IN \\(([^)]*)\\)\\)`);
  const match = checkPattern.exec(row?.sql ?? '');
  if (match?.[1] === undefined) {
    throw new Error(`No CHECK (${column} IN (...)) found on ${table}`);
  }
  return match[1].split(',').map((rawValue) => {
    const trimmed = rawValue.trim();
    return trimmed.startsWith("'") ? trimmed.slice(1, -1) : Number(trimmed);
  });
}

describe('enumerated columns match packages/contracts', () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = openSqliteDatabase(IN_MEMORY_DATABASE_LOCATION);
    applyPendingMigrations(database, ALL_MIGRATIONS);
    seedParentRows(database);
  });

  afterEach(() => {
    database.close();
  });

  describe.each(ENUMERATED_COLUMNS)('$table.$column', (enumeratedColumn) => {
    it('accepts every value defined in contracts', () => {
      enumeratedColumn.contractValues.forEach((value, index) => {
        expect(() =>
          enumeratedColumn.insertRowWith(database, value, `valid-${index}`),
        ).not.toThrow();
      });
    });

    it(`rejects ${String(enumeratedColumn.invalidValue)}`, () => {
      expect(() =>
        enumeratedColumn.insertRowWith(database, enumeratedColumn.invalidValue, 'invalid'),
      ).toThrow(/CHECK constraint failed/);
    });

    it('declares exactly the contract values in its CHECK constraint', () => {
      expect(
        readCheckedValues(database, enumeratedColumn.table, enumeratedColumn.column).sort(),
      ).toEqual([...enumeratedColumn.contractValues].sort());
    });
  });
});

describe('workflow step failure rules', () => {
  let database: DatabaseSync;
  const insertStep = (onFail: string, failTargetStepId: string | null, maxRetries: number) =>
    database
      .prepare(
        "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail, fail_target_step_id, max_retries) VALUES (?, 'flow', ?, 'S', 'dev', 'auto', ?, ?, ?)",
      )
      .run(`step-${nextStepPosition()}`, nextStepPosition(), onFail, failTargetStepId, maxRetries);

  beforeEach(() => {
    database = openSqliteDatabase(IN_MEMORY_DATABASE_LOCATION);
    applyPendingMigrations(database, ALL_MIGRATIONS);
    seedParentRows(database);
  });

  afterEach(() => {
    database.close();
  });

  it('requires a target step for return_to_step', () => {
    expect(() => insertStep('return_to_step', null, 0)).toThrow(/CHECK constraint failed/);
    expect(() => insertStep('return_to_step', insertStopStep(database), 0)).not.toThrow();
  });

  it.each(['retry', 'stop'])('forbids a target step for %s', (onFail) => {
    expect(() => insertStep(onFail, insertStopStep(database), 1)).toThrow(
      /CHECK constraint failed/,
    );
  });

  it('allows retry only with 1 to 5 retries', () => {
    expect(() => insertStep('retry', null, 0)).toThrow(/CHECK constraint failed/);
    expect(() => insertStep('retry', null, STEP_RETRY_LIMITS.min)).not.toThrow();
    expect(() => insertStep('retry', null, STEP_RETRY_LIMITS.max)).not.toThrow();
    expect(() => insertStep('retry', null, STEP_RETRY_LIMITS.max + 1)).toThrow(
      /CHECK constraint failed/,
    );
  });

  it('requires gate and on_fail', () => {
    expect(() =>
      database
        .prepare(
          "INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role) VALUES ('s', 'flow', 999, 'S', 'dev')",
        )
        .run(),
    ).toThrow(/NOT NULL constraint failed/);
  });
});
