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
  private readonly selectByIdStatement: StatementSync;

  constructor(@Inject(SQLITE_DATABASE) database: DatabaseSync) {
    this.selectByIdStatement = database.prepare(
      `SELECT ${STEP_COLUMNS} FROM n8n_steps WHERE id = ?`,
    );
  }

  findStep(stepId: string): N8nStep | undefined {
    const row = this.selectByIdStatement.get(stepId) as N8nStepRow | undefined;
    return row === undefined ? undefined : restoreStep(row);
  }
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
