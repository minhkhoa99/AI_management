import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import type { N8nResultFormat, N8nStepRunner, TaskReviewPolicy } from '@aiteam/contracts';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import type { N8nStep } from '../../domain/entities/n8n-step';
import type { N8nStepRepository } from '../../domain/repositories/n8n-step.repository';

interface N8nStepRow {
  id: string;
  name: string;
  instructions: string;
  result_json: string;
  review_policy: TaskReviewPolicy;
  daily_limit: number;
  runner_json: string;
  problem: string | null;
}

const STEP_COLUMNS =
  'id, name, instructions, result_json, review_policy, daily_limit, runner_json, problem';

@Injectable()
export class SqliteN8nStepRepository implements N8nStepRepository {
  private readonly selectAllStatement: StatementSync;
  private readonly selectByIdStatement: StatementSync;
  private readonly insertStatement: StatementSync;
  private readonly updateStatement: StatementSync;
  private readonly deleteStatement: StatementSync;
  private readonly recordProblemStatement: StatementSync;

  constructor(@Inject(SQLITE_DATABASE) database: DatabaseSync) {
    this.selectAllStatement = database.prepare(
      `SELECT ${STEP_COLUMNS} FROM n8n_steps ORDER BY rowid`,
    );
    this.selectByIdStatement = database.prepare(
      `SELECT ${STEP_COLUMNS} FROM n8n_steps WHERE id = ?`,
    );
    this.insertStatement = database.prepare(
      `INSERT INTO n8n_steps (name, instructions, result_json, review_policy, daily_limit, runner_json, department_id, problem, id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.updateStatement = database.prepare(
      `UPDATE n8n_steps SET name = ?, instructions = ?, result_json = ?, review_policy = ?,
         daily_limit = ?, runner_json = ?, department_id = ?, problem = ? WHERE id = ?`,
    );
    this.deleteStatement = database.prepare('DELETE FROM n8n_steps WHERE id = ?');
    this.recordProblemStatement = database.prepare('UPDATE n8n_steps SET problem = ? WHERE id = ?');
  }

  listSteps(): N8nStep[] {
    return (this.selectAllStatement.all() as unknown as N8nStepRow[]).map(restoreStep);
  }

  findStep(stepId: string): N8nStep | undefined {
    const row = this.selectByIdStatement.get(stepId) as N8nStepRow | undefined;
    return row === undefined ? undefined : restoreStep(row);
  }

  insertStep(step: N8nStep): void {
    this.insertStatement.run(...describeColumns(step));
  }

  updateStep(step: N8nStep): void {
    this.updateStatement.run(...describeColumns(step));
  }

  deleteStep(stepId: string): void {
    this.deleteStatement.run(stepId);
  }

  recordProblem(stepId: string, problem: string | null): void {
    this.recordProblemStatement.run(problem, stepId);
  }
}

/** In the order of the insert and update statements, the id last. */
function describeColumns(step: N8nStep): Array<string | number | null> {
  return [
    step.name,
    step.instructions,
    JSON.stringify(step.result),
    step.reviewPolicy,
    step.dailyLimit,
    JSON.stringify(step.runner),
    step.runner.kind === 'department' ? step.runner.task.departmentId : null,
    step.problem,
    step.id,
  ];
}

function restoreStep(row: N8nStepRow): N8nStep {
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions,
    result: JSON.parse(row.result_json) as N8nResultFormat,
    reviewPolicy: row.review_policy,
    dailyLimit: row.daily_limit,
    runner: JSON.parse(row.runner_json) as N8nStepRunner,
    problem: row.problem,
  };
}
