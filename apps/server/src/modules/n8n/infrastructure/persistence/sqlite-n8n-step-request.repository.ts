import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import type { N8nStepRequestRepository } from '../../domain/repositories/n8n-step-request.repository';

const REQUEST_COLUMNS =
  'id, connection_id, flow_id, execution_id, wait_node, wait_round, step_id, step_name, resume_url_encrypted, input_text, status, outcome_json, problem, feedback, task_id, attempts, run_after, started_at, sent_at, created_at';
const OPEN = "status NOT IN ('returned', 'abandoned')";

@Injectable()
export class SqliteN8nStepRequestRepository implements N8nStepRequestRepository {
  private readonly insertStatement: StatementSync;
  private readonly openOfRunStatement: StatementSync;

  constructor(@Inject(SQLITE_DATABASE) database: DatabaseSync) {
    this.insertStatement = database.prepare(
      `INSERT INTO n8n_step_requests (${REQUEST_COLUMNS})
       VALUES (${REQUEST_COLUMNS.split(', ')
         .map(() => '?')
         .join(', ')})
       ON CONFLICT (connection_id, execution_id, wait_node, wait_round) DO NOTHING`,
    );
    this.openOfRunStatement = database.prepare(
      `SELECT 1 FROM n8n_step_requests WHERE connection_id = ? AND execution_id = ? AND ${OPEN} LIMIT 1`,
    );
  }

  insertRequest(request: N8nStepRequest): void {
    const state = request.toState();
    this.insertStatement.run(
      state.id,
      state.connectionId,
      state.flowId,
      state.executionId,
      state.waitNode,
      state.waitRound,
      state.stepId,
      state.stepName,
      state.encryptedResumeUrl,
      state.input,
      state.status,
      state.outcome === null ? null : JSON.stringify(state.outcome),
      state.problem,
      state.feedback,
      state.taskId,
      state.attempts,
      state.runAfter,
      state.startedAt,
      state.sentAt,
      state.createdAt,
    );
  }

  hasOpenRequestOfRun(connectionId: string, executionId: string): boolean {
    return this.openOfRunStatement.get(connectionId, executionId) !== undefined;
  }
}
