import { expect, it } from 'vitest';
import { applyPendingMigrations } from '../migration-runner';
import { IN_MEMORY_DATABASE_LOCATION, openSqliteDatabase } from '../sqlite-connection';
import { ALL_MIGRATIONS } from './index';

it('migration 022 keeps one request per wait and outlives its step and task', () => {
  const database = openSqliteDatabase(IN_MEMORY_DATABASE_LOCATION);
  try {
    applyPendingMigrations(database, ALL_MIGRATIONS);
    database.exec(`
      INSERT INTO departments (id, name, color) VALUES ('dept', 'Dev', '#3B82F6');
      INSERT INTO tasks (id, department_id, title, priority) VALUES ('task', 'dept', 'T', 2);
      INSERT INTO n8n_connections (id, name, base_url, encrypted_key) VALUES ('n8n', 'N', 'http://localhost:5678', 'x');
      INSERT INTO n8n_steps (id, name, instructions, result_json, review_policy, daily_limit, runner_json)
        VALUES ('step', 'S', 'I', '{}', 'unattended', 20, '{}');
    `);
    const insertRequest = (id: string, waitRound: number) =>
      database
        .prepare(
          "INSERT INTO n8n_step_requests (id, connection_id, flow_id, execution_id, wait_node, wait_round, step_id, step_name, task_id, status) VALUES (?, 'n8n', 'flow', '7', 'Chờ', ?, 'step', 'S', 'task', 'working')",
        )
        .run(id, waitRound);
    insertRequest('r0', 0);
    insertRequest('r1', 1);
    expect(() => insertRequest('again', 0)).toThrow(/UNIQUE constraint failed/);

    database.exec('DELETE FROM n8n_steps; DELETE FROM tasks;');
    expect(
      database
        .prepare("SELECT step_id, step_name, task_id FROM n8n_step_requests WHERE id = 'r0'")
        .get(),
    ).toEqual({ step_id: null, step_name: 'S', task_id: null });
  } finally {
    database.close();
  }
});
