import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPendingMigrations } from '../migration-runner';
import { IN_MEMORY_DATABASE_LOCATION, openSqliteDatabase } from '../sqlite-connection';
import { ALL_MIGRATIONS } from './index';

describe('migration 017 schedules', () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = openSqliteDatabase(IN_MEMORY_DATABASE_LOCATION);
    applyPendingMigrations(
      database,
      ALL_MIGRATIONS.filter((migration) => migration.version < 17),
    );
    database.exec(`
      INSERT INTO departments (id, name, color) VALUES ('dev', 'Dev', '#3B82F6');
      INSERT INTO tasks (id, department_id, title, priority) VALUES ('t1', 'dev', 'Có sẵn', 2);
      INSERT INTO approvals (id, task_id, summary, detail_json, status, kind, created_at, decision_note)
        VALUES ('a1', 't1', 'Duyệt', '{"request":"x"}', 'approved', 'sensitive_action', '2026-12-01', 'ok');
    `);
    applyPendingMigrations(database, ALL_MIGRATIONS);
    database.exec(`
      INSERT INTO schedules (id, department_id, timing_json, anchor_at, template_json, review_policy, next_due_at)
        VALUES ('s1', 'dev', '{}', '2026-12-24', '{}', 'final_review', '2026-12-25');
    `);
  });

  afterEach(() => {
    database.close();
  });

  const insertRun = (id: string, trigger: string, taskId: string | null = null) =>
    database
      .prepare(
        "INSERT INTO schedule_runs (id, schedule_id, task_id, run_trigger, due_at) VALUES (?, 's1', ?, ?, '2026-12-25')",
      )
      .run(id, taskId, trigger);

  it('keeps existing approvals and their cascade', () => {
    expect(database.prepare('SELECT * FROM approvals').all()).toEqual([
      {
        id: 'a1',
        task_id: 't1',
        summary: 'Duyệt',
        detail_json: '{"request":"x"}',
        status: 'approved',
        decided_at: null,
        kind: 'sensitive_action',
        created_at: '2026-12-01',
        decision_note: 'ok',
      },
    ]);
    database.exec("DELETE FROM tasks WHERE id = 't1'");
    expect(database.prepare('SELECT id FROM approvals').all()).toEqual([]);
  });

  it('runs an occurrence once, but any number of manual runs', () => {
    insertRun('r1', 'scheduled');
    expect(() => insertRun('r2', 'catch_up')).toThrow(/UNIQUE constraint failed/);
    insertRun('r3', 'manual');
    insertRun('r4', 'manual');
  });

  it('keeps the run when its task is deleted, and drops runs with the schedule', () => {
    insertRun('r1', 'scheduled', 't1');
    database.exec("DELETE FROM tasks WHERE id = 't1'");
    expect(database.prepare('SELECT id, task_id FROM schedule_runs').all()).toEqual([
      { id: 'r1', task_id: null },
    ]);
    database.exec("DELETE FROM schedules WHERE id = 's1'");
    expect(database.prepare('SELECT id FROM schedule_runs').all()).toEqual([]);
  });

  it('refuses to delete a department with schedules, and an off schedule with a due time', () => {
    database.exec("DELETE FROM tasks WHERE id = 't1'");
    expect(() => database.exec("DELETE FROM departments WHERE id = 'dev'")).toThrow(/FOREIGN KEY/);
    expect(() => database.exec('UPDATE schedules SET enabled = 0')).toThrow(/CHECK/);
  });
});
