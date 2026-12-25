import { expect, it } from 'vitest';
import { applyPendingMigrations } from '../migration-runner';
import { IN_MEMORY_DATABASE_LOCATION, openSqliteDatabase } from '../sqlite-connection';
import { ALL_MIGRATIONS } from './index';

it('migration 020 keeps every agent and workflow step, handoffs and return targets included', () => {
  const database = openSqliteDatabase(IN_MEMORY_DATABASE_LOCATION);
  try {
    applyPendingMigrations(
      database,
      ALL_MIGRATIONS.filter((migration) => migration.version < 20),
    );
    database.exec(`
      INSERT INTO departments (id, name, color) VALUES ('dev', 'Dev', '#3B82F6');
      INSERT INTO departments (id, name, color) VALUES ('review', 'Review', '#22C55E');
      INSERT INTO agents (id, name, role, provider, model, access_level, network_access, enabled)
        VALUES ('a1', 'An', 'writer', 'codex', 'm', 'edit_workspace', 1, 0);
      INSERT INTO positions (id, department_id, agent_id, title) VALUES ('p1', 'dev', 'a1', 'Viết');
      INSERT INTO workflows (id, department_id, name) VALUES ('flow', 'dev', 'Flow');
      INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail, max_retries, required_output)
        VALUES ('s1', 'flow', 0, 'Viết', 'writer', 'auto', 'retry', 2, 'Bản nháp');
      INSERT INTO workflow_steps (id, workflow_id, position, name, owner_role, gate, on_fail, fail_target_step_id, handoff_department_id)
        VALUES ('s2', 'flow', 1, 'Giao', 'department', 'auto', 'return_to_step', 's1', 'review');
    `);
    const readRows = () =>
      ['agents', 'positions', 'workflow_steps'].map((table) =>
        database.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      );
    const before = readRows();
    applyPendingMigrations(database, ALL_MIGRATIONS);
    expect(readRows()).toEqual(before);
    database.exec("UPDATE agents SET role = 'Tuyển dụng'");
    database.exec("UPDATE workflow_steps SET owner_role = 'Tuyển dụng' WHERE id = 's1'");
    for (const role of ['', 'user', 'department']) {
      expect(() => database.prepare('UPDATE agents SET role = ?').run(role)).toThrow(
        /CHECK constraint failed/,
      );
    }
  } finally {
    database.close();
  }
});
