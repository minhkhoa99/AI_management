import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import {
  createTaskRequestSchema,
  FINISHED_TASK_STATUSES,
  type ScheduleDelivery,
  type ScheduleRun,
  scheduleTimingSchema,
  type ScheduleRunTrigger,
  type TaskReviewPolicy,
  type TaskStatus,
} from '@aiteam/contracts';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import { LiveUpdateHub } from '../../../../shared/events/live-update-hub';
import { formatTaskCode } from '../../../orchestration/domain/entities/task';
import { type PlannedRun, Schedule } from '../../domain/entities/schedule';
import type { ScheduleRepository } from '../../domain/repositories/schedule.repository';

interface ScheduleRow {
  id: string;
  enabled: number;
  timing_json: string;
  anchor_at: string;
  template_json: string;
  review_policy: TaskReviewPolicy;
  output_step_id: string | null;
  delivery_action_id: string | null;
  delivery_limit: number | null;
  next_due_at: string | null;
  problem: string | null;
}

interface RunRow {
  id: string;
  run_trigger: ScheduleRunTrigger;
  due_at: string;
  is_trial: number;
  counts_json: string;
  created_at: string;
  task_id: string | null;
  sequence_number: number;
  status: TaskStatus;
  assignee_agent_id: string | null;
}

const SCHEDULE_COLUMNS =
  'id, enabled, timing_json, anchor_at, template_json, review_policy, output_step_id, delivery_action_id, delivery_limit, next_due_at, problem';
const FINISHED_LIST = FINISHED_TASK_STATUSES.map((status) => `'${status}'`).join(', ');
const UNFINISHED_RUN = `SELECT 1 FROM schedule_runs r JOIN tasks t ON t.id = r.task_id
  WHERE r.schedule_id = s.id AND t.status NOT IN (${FINISHED_LIST})
    AND r.is_trial = `;

@Injectable()
export class SqliteScheduleRepository implements ScheduleRepository {
  private readonly insertStatement: StatementSync;
  private readonly updateStatement: StatementSync;
  private readonly deleteStatement: StatementSync;
  private readonly selectByIdStatement: StatementSync;
  private readonly selectAllStatement: StatementSync;
  private readonly selectDueStatement: StatementSync;
  private readonly recordProblemStatement: StatementSync;
  private readonly insertRunStatement: StatementSync;
  private readonly unfinishedRunStatement: StatementSync;
  private readonly selectRunsStatement: StatementSync;
  private readonly selectReleasableStatement: StatementSync;

  constructor(
    @Inject(SQLITE_DATABASE) database: DatabaseSync,
    private readonly liveUpdateHub: LiveUpdateHub,
  ) {
    this.insertStatement = database.prepare(
      `INSERT INTO schedules (enabled, timing_json, anchor_at, template_json, review_policy,
         output_step_id, delivery_action_id, delivery_limit, next_due_at, problem, department_id, id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.updateStatement = database.prepare(
      `UPDATE schedules SET enabled = ?, timing_json = ?, anchor_at = ?, template_json = ?,
         review_policy = ?, output_step_id = ?, delivery_action_id = ?, delivery_limit = ?, next_due_at = ?, problem = ?, department_id = ?,
         retry_after = NULL
       WHERE id = ?`,
    );
    this.deleteStatement = database.prepare('DELETE FROM schedules WHERE id = ?');
    this.selectByIdStatement = database.prepare(
      `SELECT ${SCHEDULE_COLUMNS} FROM schedules WHERE id = ?`,
    );
    this.selectAllStatement = database.prepare(
      `SELECT ${SCHEDULE_COLUMNS} FROM schedules ORDER BY created_at, rowid`,
    );
    this.selectDueStatement = database.prepare(
      `SELECT s.id FROM schedules s
        WHERE s.next_due_at <= ? AND (s.retry_after IS NULL OR s.retry_after <= ?)
          AND NOT EXISTS (${UNFINISHED_RUN} 0)
        ORDER BY s.next_due_at`,
    );
    this.recordProblemStatement = database.prepare(
      'UPDATE schedules SET problem = ?, retry_after = ? WHERE id = ?',
    );
    this.insertRunStatement = database.prepare(
      `INSERT INTO schedule_runs (id, schedule_id, task_id, run_trigger, due_at, is_trial,
         delivery_action_id, delivery_limit) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.unfinishedRunStatement = database.prepare(
      `SELECT 1 FROM schedules s WHERE s.id = ? AND EXISTS (${UNFINISHED_RUN} ?)`,
    );
    this.selectRunsStatement = database.prepare(
      `SELECT r.id, r.run_trigger, r.due_at, r.created_at, r.task_id, r.is_trial,
              (SELECT json_group_object(status, items) FROM (
                SELECT status, COUNT(*) AS items FROM deliveries
                 WHERE run_id = r.id GROUP BY status)) AS counts_json,
              t.sequence_number, t.status, t.assignee_agent_id
         FROM schedule_runs r LEFT JOIN tasks t ON t.id = r.task_id
        WHERE r.schedule_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
    );
    this.selectReleasableStatement = database.prepare(
      `SELECT t.id FROM (
         SELECT task_id FROM schedule_runs WHERE schedule_id = ?
          ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
       ) old_runs JOIN tasks t ON t.id = old_runs.task_id
       WHERE t.worktree_path IS NOT NULL AND t.status IN (${FINISHED_LIST})`,
    );
  }

  insertSchedule(schedule: Schedule): void {
    this.insertStatement.run(...toColumns(schedule));
    this.announceScheduleChange();
  }

  updateSchedule(schedule: Schedule): void {
    this.updateStatement.run(...toColumns(schedule));
    this.announceScheduleChange();
  }

  deleteSchedule(scheduleId: string): void {
    this.deleteStatement.run(scheduleId);
    this.announceScheduleChange();
  }

  findSchedule(scheduleId: string): Schedule | undefined {
    const row = this.selectByIdStatement.get(scheduleId) as ScheduleRow | undefined;
    return row === undefined ? undefined : restoreSchedule(row);
  }

  listSchedules(): Schedule[] {
    return (this.selectAllStatement.all() as unknown as ScheduleRow[]).map(restoreSchedule);
  }

  listDueScheduleIds(nowIso: string): string[] {
    return readIds(this.selectDueStatement.all(nowIso, nowIso));
  }

  recordProblem(scheduleId: string, problem: string, retryAfterIso: string): void {
    this.recordProblemStatement.run(problem, retryAfterIso, scheduleId);
    this.announceScheduleChange();
  }

  insertRun(input: {
    runId: string;
    scheduleId: string;
    taskId: string;
    plannedRun: PlannedRun;
    delivery: ScheduleDelivery | null;
  }): void {
    this.insertRunStatement.run(
      input.runId,
      input.scheduleId,
      input.taskId,
      input.plannedRun.trigger,
      input.plannedRun.dueAt,
      input.plannedRun.isTrial ? 1 : 0,
      input.delivery?.actionId ?? null,
      input.delivery?.limit ?? null,
    );
    this.announceScheduleChange();
  }

  hasUnfinishedRun(scheduleId: string, isTrial = false): boolean {
    return this.unfinishedRunStatement.get(scheduleId, isTrial ? 1 : 0) !== undefined;
  }

  listRuns(scheduleId: string, limit: number): ScheduleRun[] {
    const rows = this.selectRunsStatement.all(scheduleId, limit) as unknown as RunRow[];
    return rows.map((row) => ({
      id: row.id,
      trigger: row.run_trigger,
      dueAt: row.due_at,
      isTrial: Number(row.is_trial) === 1,
      deliveryCounts: JSON.parse(row.counts_json) as ScheduleRun['deliveryCounts'],
      createdAt: row.created_at,
      task:
        row.task_id === null
          ? null
          : {
              id: row.task_id,
              code: formatTaskCode(Number(row.sequence_number)),
              status: row.status,
              assigneeAgentId: row.assignee_agent_id,
            },
    }));
  }

  listTaskIdsToRelease(scheduleId: string, keptRuns: number): string[] {
    return readIds(this.selectReleasableStatement.all(scheduleId, keptRuns));
  }

  private announceScheduleChange(): void {
    this.liveUpdateHub.publishLiveUpdate({
      type: 'schedule.changed',
      taskId: null,
      departmentId: null,
      agentId: null,
      event: null,
    });
  }
}

function readIds(rows: unknown): string[] {
  return (rows as Array<{ id: string }>).map((row) => row.id);
}

function toColumns(schedule: Schedule) {
  const state = schedule.toState();
  return [
    state.enabled ? 1 : 0,
    JSON.stringify(state.timing),
    state.anchorAt,
    JSON.stringify(state.template),
    state.reviewPolicy,
    state.outputStepId,
    state.delivery?.actionId ?? null,
    state.delivery?.limit ?? null,
    state.nextDueAt,
    state.problem,
    state.template.departmentId,
    state.id,
  ] as const;
}

function restoreSchedule(row: ScheduleRow): Schedule {
  return Schedule.restore({
    id: row.id,
    enabled: Number(row.enabled) === 1,
    timing: scheduleTimingSchema.parse(JSON.parse(row.timing_json)),
    anchorAt: row.anchor_at,
    template: createTaskRequestSchema.parse(JSON.parse(row.template_json)),
    reviewPolicy: row.review_policy,
    outputStepId: row.output_step_id,
    delivery:
      row.delivery_action_id === null
        ? null
        : { actionId: row.delivery_action_id, limit: Number(row.delivery_limit) },
    nextDueAt: row.next_due_at,
    problem: row.problem,
  });
}
