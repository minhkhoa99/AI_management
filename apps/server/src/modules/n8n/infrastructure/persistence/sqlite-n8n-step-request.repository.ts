import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import { FINISHED_TASK_STATUSES, type N8nRequestStatus } from '@aiteam/contracts';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import { LiveUpdateHub } from '../../../../shared/events/live-update-hub';
import {
  N8nStepRequest,
  type N8nStepRequestState,
  type StepOutcome,
} from '../../domain/entities/n8n-step-request';
import type { N8nStepRequestRepository } from '../../domain/repositories/n8n-step-request.repository';

interface N8nStepRequestRow {
  id: string;
  connection_id: string;
  flow_id: string;
  execution_id: string;
  wait_node: string;
  wait_round: number;
  step_id: string | null;
  step_name: string;
  resume_url_encrypted: string | null;
  input_text: string;
  created_at: string;
  status: N8nRequestStatus;
  outcome_json: string | null;
  problem: string | null;
  feedback: string | null;
  task_id: string | null;
  attempts: number;
  run_after: string | null;
  started_at: string | null;
  sent_at: string | null;
  outbox_rejections: number;
}

const RECEIVED_COLUMNS = [
  'id',
  'connection_id',
  'flow_id',
  'execution_id',
  'wait_node',
  'wait_round',
  'step_id',
  'step_name',
  'resume_url_encrypted',
  'input_text',
  'created_at',
];
const PROGRESS_COLUMNS = [
  'status',
  'outcome_json',
  'problem',
  'feedback',
  'task_id',
  'attempts',
  'run_after',
  'started_at',
  'sent_at',
  'outbox_rejections',
];
const COLUMNS = [...RECEIVED_COLUMNS, ...PROGRESS_COLUMNS].join(', ');
const FINISHED_LIST = FINISHED_TASK_STATUSES.map((status) => `'${status}'`).join(', ');
const OPEN = "status NOT IN ('returned', 'abandoned')";

@Injectable()
export class SqliteN8nStepRequestRepository implements N8nStepRequestRepository {
  private readonly insertStatement: StatementSync;
  private readonly updateStatement: StatementSync;
  private readonly selectByIdStatement: StatementSync;
  private readonly openOfRunStatement: StatementSync;
  private readonly openOfConnectionStatement: StatementSync;
  private readonly openOfStepStatement: StatementSync;
  private readonly inWorkStatement: StatementSync;
  private readonly oldestReceivedStatement: StatementSync;
  private readonly countStartedStatement: StatementSync;
  private readonly clearWaitsStatement: StatementSync;
  private readonly requeueAnswersStatement: StatementSync;
  private readonly inDepartmentsStatement: StatementSync;
  private readonly ofTaskStatement: StatementSync;
  private readonly openOutboxStatement: StatementSync;
  private readonly releasableStatement: StatementSync;
  private readonly returningStatement: StatementSync;
  private readonly ofFlowStatement: StatementSync;
  private readonly allOpenOfConnectionStatement: StatementSync;
  private readonly waitingApprovalStatement: StatementSync;

  constructor(
    @Inject(SQLITE_DATABASE) database: DatabaseSync,
    private readonly liveUpdateHub: LiveUpdateHub,
  ) {
    const placeholders = [...RECEIVED_COLUMNS, ...PROGRESS_COLUMNS].map(() => '?').join(', ');
    this.insertStatement = database.prepare(
      `INSERT INTO n8n_step_requests (${COLUMNS}) VALUES (${placeholders})
       ON CONFLICT (connection_id, execution_id, wait_node, wait_round) DO NOTHING`,
    );
    this.updateStatement = database.prepare(
      `UPDATE n8n_step_requests SET ${PROGRESS_COLUMNS.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`,
    );
    this.selectByIdStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE id = ?`,
    );
    this.openOfRunStatement = database.prepare(
      `SELECT 1 FROM n8n_step_requests WHERE connection_id = ? AND execution_id = ? AND ${OPEN} LIMIT 1`,
    );
    this.openOfConnectionStatement = database.prepare(
      `SELECT 1 FROM n8n_step_requests WHERE connection_id = ? AND ${OPEN} LIMIT 1`,
    );
    this.openOfStepStatement = database.prepare(
      `SELECT 1 FROM n8n_step_requests WHERE step_id = ? AND ${OPEN} LIMIT 1`,
    );
    this.inWorkStatement = database.prepare(
      "SELECT 1 FROM n8n_step_requests WHERE step_id = ? AND status = 'working' LIMIT 1",
    );
    this.oldestReceivedStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE step_id = ? AND status = 'received' ORDER BY rowid LIMIT 1`,
    );
    this.countStartedStatement = database.prepare(
      'SELECT count(*) AS started FROM n8n_step_requests WHERE step_id = ? AND started_at >= ?',
    );
    this.clearWaitsStatement = database.prepare(
      "UPDATE n8n_step_requests SET run_after = NULL WHERE step_id = ? AND status = 'received'",
    );
    this.requeueAnswersStatement = database.prepare(
      `UPDATE n8n_step_requests SET status = 'received' WHERE status = 'working'
         AND step_id IN (SELECT id FROM n8n_steps WHERE json_extract(runner_json, '$.kind') = 'answer')`,
    );
    this.inDepartmentsStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE status = 'working'
         AND step_id IN (SELECT id FROM n8n_steps WHERE json_extract(runner_json, '$.kind') = 'department')`,
    );
    this.ofTaskStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE task_id = ?`,
    );
    this.openOutboxStatement = database.prepare(
      'UPDATE n8n_step_requests SET outbox_opened = 1 WHERE task_id = ? AND outbox_opened = 0',
    );
    this.releasableStatement = database.prepare(
      `SELECT t.id FROM (
         SELECT task_id FROM n8n_step_requests WHERE step_id = ? AND task_id IS NOT NULL
          ORDER BY rowid DESC LIMIT -1 OFFSET ?
       ) old_requests JOIN tasks t ON t.id = old_requests.task_id
       WHERE t.worktree_path IS NOT NULL AND t.status IN (${FINISHED_LIST})`,
    );
    this.returningStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests
       WHERE status = 'returning' AND (run_after IS NULL OR run_after <= ?) ORDER BY rowid`,
    );
    this.ofFlowStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests
       WHERE connection_id = ? AND flow_id = ? ORDER BY rowid DESC LIMIT ?`,
    );
    this.allOpenOfConnectionStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE connection_id = ? AND ${OPEN} ORDER BY rowid`,
    );
    this.waitingApprovalStatement = database.prepare(
      `SELECT ${COLUMNS} FROM n8n_step_requests WHERE status = 'waiting_approval' ORDER BY rowid`,
    );
  }

  insertRequest(request: N8nStepRequest): boolean {
    const state = request.toState();
    const { changes } = this.insertStatement.run(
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
      state.createdAt,
      ...describeProgress(state),
    );
    if (Number(changes) === 0) return false;
    this.announceRequestChange();
    return true;
  }

  findRequest(requestId: string): N8nStepRequest | undefined {
    return restoreRequest(this.selectByIdStatement.get(requestId));
  }

  updateRequest(request: N8nStepRequest): void {
    this.updateStatement.run(...describeProgress(request.toState()), request.id);
    this.announceRequestChange();
  }

  hasOpenRequestOfRun(connectionId: string, executionId: string): boolean {
    return this.openOfRunStatement.get(connectionId, executionId) !== undefined;
  }

  hasOpenRequestOfConnection(connectionId: string): boolean {
    return this.openOfConnectionStatement.get(connectionId) !== undefined;
  }

  hasOpenRequestOfStep(stepId: string): boolean {
    return this.openOfStepStatement.get(stepId) !== undefined;
  }

  hasRequestInWork(stepId: string): boolean {
    return this.inWorkStatement.get(stepId) !== undefined;
  }

  findOldestReceived(stepId: string): N8nStepRequest | undefined {
    return restoreRequest(this.oldestReceivedStatement.get(stepId));
  }

  countStartedSince(stepId: string, since: string): number {
    return (this.countStartedStatement.get(stepId, since) as { started: number }).started;
  }

  clearWaits(stepId: string): void {
    this.clearWaitsStatement.run(stepId);
  }

  listRequestsInDepartments(): N8nStepRequest[] {
    return this.inDepartmentsStatement.all().map(restoreRow);
  }

  findRequestOfTask(taskId: string): N8nStepRequest | undefined {
    return restoreRequest(this.ofTaskStatement.get(taskId));
  }

  openOutbox(taskId: string): boolean {
    return Number(this.openOutboxStatement.run(taskId).changes) === 1;
  }

  listTaskIdsToRelease(stepId: string, keptTasks: number): string[] {
    return (this.releasableStatement.all(stepId, keptTasks) as Array<{ id: string }>).map(
      ({ id }) => id,
    );
  }

  listReturning(now: string): N8nStepRequest[] {
    return this.returningStatement.all(now).map(restoreRow);
  }

  listRequestsOfFlow(connectionId: string, flowId: string, limit: number): N8nStepRequest[] {
    return this.ofFlowStatement.all(connectionId, flowId, limit).map(restoreRow);
  }

  listOpenRequestsOfConnection(connectionId: string): N8nStepRequest[] {
    return this.allOpenOfConnectionStatement.all(connectionId).map(restoreRow);
  }

  listRequestsWaitingApproval(): N8nStepRequest[] {
    return this.waitingApprovalStatement.all().map(restoreRow);
  }

  requeueInterruptedAnswers(): void {
    this.requeueAnswersStatement.run();
  }

  private announceRequestChange(): void {
    this.liveUpdateHub.publishLiveUpdate({
      type: 'n8n_request.changed',
      taskId: null,
      departmentId: null,
      agentId: null,
      event: null,
    });
  }
}

/** In the order of PROGRESS_COLUMNS. */
function describeProgress(state: N8nStepRequestState): Array<string | number | null> {
  return [
    state.status,
    state.outcome === null ? null : JSON.stringify(state.outcome),
    state.problem,
    state.feedback,
    state.taskId,
    state.attempts,
    state.runAfter,
    state.startedAt,
    state.sentAt,
    state.outboxRejections,
  ];
}

function restoreRequest(found: unknown): N8nStepRequest | undefined {
  return found === undefined ? undefined : restoreRow(found);
}

function restoreRow(found: unknown): N8nStepRequest {
  const row = found as N8nStepRequestRow;
  return N8nStepRequest.restore({
    id: row.id,
    connectionId: row.connection_id,
    flowId: row.flow_id,
    executionId: row.execution_id,
    waitNode: row.wait_node,
    waitRound: row.wait_round,
    stepId: row.step_id,
    stepName: row.step_name,
    encryptedResumeUrl: row.resume_url_encrypted,
    input: row.input_text,
    createdAt: row.created_at,
    status: row.status,
    outcome: row.outcome_json === null ? null : (JSON.parse(row.outcome_json) as StepOutcome),
    problem: row.problem,
    feedback: row.feedback,
    taskId: row.task_id,
    attempts: row.attempts,
    runAfter: row.run_after,
    startedAt: row.started_at,
    sentAt: row.sent_at,
    outboxRejections: row.outbox_rejections,
  });
}
