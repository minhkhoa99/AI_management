import type { DatabaseSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import { type DeliveryStatus, KEY_HOLDING_DELIVERY_STATUSES } from '@aiteam/contracts';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import {
  TRANSACTION_RUNNER,
  type TransactionRunner,
} from '../../../../shared/database/transaction-runner';
import { LiveUpdateHub } from '../../../../shared/events/live-update-hub';
import type {
  DeliveringRun,
  DeliveryFile,
  DeliveryRecord,
  DeliveryRepository,
  NewDelivery,
} from '../../domain/repositories/delivery.repository';
import type { RenderedMessage } from '../../domain/rendered-message';

interface DeliveryRow {
  id: string;
  action_id: string;
  run_id: string | null;
  position: number;
  fields_json: string;
  files_json: string;
  rendered_json: string;
  dedupe_key: string;
  status: DeliveryStatus;
  attempts: number;
  retry_after: string | null;
  detail: string | null;
  created_at: string;
  sent_at: string | null;
}

interface RunRow {
  id: string;
  task_id: string;
  delivery_action_id: string;
  delivery_limit: number;
  is_trial: number;
  settled_at: string | null;
  outbox_rejections: number;
}

const DELIVERY_COLUMNS = `id, action_id, run_id, position, fields_json, files_json, rendered_json,
  dedupe_key, status, attempts, retry_after, detail, created_at, sent_at`;
const RUN_COLUMNS = `r.id, r.task_id, r.delivery_action_id, r.delivery_limit, r.is_trial,
  r.settled_at, r.outbox_rejections`;
/** Its task may still succeed and then sends. A failed one sends only if the user reruns it. */
const OPEN_RUN = `SELECT 1 FROM schedule_runs r JOIN tasks t ON t.id = r.task_id
  WHERE r.delivery_action_id IS NOT NULL AND r.is_trial = 0 AND r.settled_at IS NULL
    AND t.status NOT IN ('failed', 'cancelled')`;
const KEY_HOLDERS = KEY_HOLDING_DELIVERY_STATUSES.map((status) => `'${status}'`).join(', ');
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

@Injectable()
export class SqliteDeliveryRepository implements DeliveryRepository {
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(
    @Inject(SQLITE_DATABASE) private readonly database: DatabaseSync,
    @Inject(TRANSACTION_RUNNER) private readonly transactionRunner: TransactionRunner,
    private readonly liveUpdateHub: LiveUpdateHub,
  ) {
    this.statements = prepareStatements(database);
  }

  findDeliveringRun(taskId: string): DeliveringRun | undefined {
    const row = this.statements.runOfTask.get(taskId) as RunRow | undefined;
    return row === undefined ? undefined : toRun(row);
  }

  listRunsToSettle(): DeliveringRun[] {
    return (this.statements.runsToSettle.all() as unknown as RunRow[]).map(toRun);
  }

  hasOpenRun(owner: { actionId: string } | { scheduleId: string }): boolean {
    const row =
      'actionId' in owner
        ? this.statements.openRunOfAction.get(owner.actionId)
        : this.statements.openRunOfSchedule.get(owner.scheduleId);
    return row !== undefined;
  }

  openOutbox(taskId: string): boolean {
    return Number(this.statements.openOutbox.run(taskId).changes) === 1;
  }

  markRunSettled(runId: string): void {
    this.statements.settleRun.run(runId);
    this.announceChange();
  }

  recordOutboxRejections(runId: string, rejections: number): void {
    this.statements.recordRejections.run(rejections, runId);
  }

  replaceUnsentDeliveries(runId: string, deliveries: readonly NewDelivery[]): string[] {
    const removed = this.transactionRunner.runInTransaction(() => {
      const removedIds = readIds(this.statements.deleteUnsentOfRun.all(runId));
      for (const delivery of deliveries) {
        this.statements.insertDelivery.run(
          delivery.id,
          delivery.actionId,
          runId,
          delivery.position,
          JSON.stringify(delivery.texts),
          JSON.stringify(delivery.files),
          JSON.stringify(delivery.rendered),
          delivery.dedupeKey,
          delivery.status,
        );
      }
      return removedIds;
    });
    this.announceChange();
    return removed;
  }

  deleteAbandonedDrafts(): string[] {
    return readIds(this.statements.deleteAbandoned.all());
  }

  findDelivery(deliveryId: string): DeliveryRecord | undefined {
    const row = this.statements.deliveryById.get(deliveryId) as DeliveryRow | undefined;
    return row === undefined ? undefined : toDelivery(row);
  }

  listDeliveriesOfRun(runId: string): DeliveryRecord[] {
    return (this.statements.deliveriesOfRun.all(runId) as unknown as DeliveryRow[]).map(toDelivery);
  }

  listDeliveriesOfAction(actionId: string, limit: number): DeliveryRecord[] {
    return (
      this.statements.deliveriesOfAction.all(actionId, limit) as unknown as DeliveryRow[]
    ).map(toDelivery);
  }

  hasHistory(actionId: string): boolean {
    return this.statements.history.get(actionId) !== undefined;
  }

  hasUnsentWork(actionId: string): boolean {
    return this.statements.unsentWork.get(actionId) !== undefined;
  }

  isKeyHeld(actionId: string, dedupeKey: string): boolean {
    return this.statements.keyHolder.get(actionId, dedupeKey) !== undefined;
  }

  changeStatus(
    deliveryId: string,
    from: DeliveryStatus,
    change: { status: DeliveryStatus; detail: string | null; retryAfter?: string | null },
  ): boolean {
    const { changes } = this.statements.changeStatus.run(
      change.status,
      change.detail,
      change.retryAfter ?? null,
      change.status,
      deliveryId,
      from,
    );
    this.announceChange();
    return Number(changes) === 1;
  }

  restartDelivery(deliveryId: string, from: DeliveryStatus): boolean {
    const { changes } = this.statements.restart.run(deliveryId, from);
    this.announceChange();
    return Number(changes) === 1;
  }

  claimNextDelivery(nowIso: string): DeliveryRecord | undefined {
    // Reaches the disk before the network is touched: after a power cut this item must not look
    // unsent. (The connection normally runs with synchronous = NORMAL, see sqlite-connection.)
    this.database.exec('PRAGMA synchronous = FULL');
    try {
      const row = this.statements.claimNext.get(nowIso) as DeliveryRow | undefined;
      if (row === undefined) return undefined;
      this.announceChange();
      return toDelivery(row);
    } finally {
      this.database.exec('PRAGMA synchronous = NORMAL');
    }
  }

  markInterruptedDeliveries(detail: string): void {
    this.statements.interrupt.run(detail);
  }

  private announceChange(): void {
    this.liveUpdateHub.publishLiveUpdate({
      type: 'schedule.changed',
      taskId: null,
      departmentId: null,
      agentId: null,
      event: null,
    });
  }
}

function prepareStatements(database: DatabaseSync) {
  return {
    runOfTask: database.prepare(
      `SELECT ${RUN_COLUMNS} FROM schedule_runs r
        WHERE r.task_id = ? AND r.delivery_action_id IS NOT NULL`,
    ),
    runsToSettle: database.prepare(
      `SELECT ${RUN_COLUMNS} FROM schedule_runs r JOIN tasks t ON t.id = r.task_id
        WHERE r.delivery_action_id IS NOT NULL AND r.is_trial = 0 AND r.settled_at IS NULL
          AND t.status = 'succeeded'
        ORDER BY r.created_at, r.rowid`,
    ),
    openRunOfAction: database.prepare(`${OPEN_RUN} AND r.delivery_action_id = ? LIMIT 1`),
    openRunOfSchedule: database.prepare(`${OPEN_RUN} AND r.schedule_id = ? LIMIT 1`),
    openOutbox: database.prepare(
      'UPDATE schedule_runs SET outbox_opened = 1 WHERE task_id = ? AND outbox_opened = 0',
    ),
    settleRun: database.prepare(`UPDATE schedule_runs SET settled_at = ${NOW} WHERE id = ?`),
    recordRejections: database.prepare(
      'UPDATE schedule_runs SET outbox_rejections = ? WHERE id = ?',
    ),
    insertDelivery: database.prepare(
      `INSERT INTO deliveries (id, action_id, run_id, position, fields_json, files_json,
         rendered_json, dedupe_key, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    deleteUnsentOfRun: database.prepare(
      "DELETE FROM deliveries WHERE run_id = ? AND status IN ('draft', 'trial') RETURNING id",
    ),
    deleteAbandoned: database.prepare(
      `DELETE FROM deliveries WHERE status = 'draft' AND NOT EXISTS (
         SELECT 1 FROM schedule_runs r WHERE r.id = deliveries.run_id AND r.task_id IS NOT NULL)
       RETURNING id`,
    ),
    deliveryById: database.prepare(`SELECT ${DELIVERY_COLUMNS} FROM deliveries WHERE id = ?`),
    deliveriesOfRun: database.prepare(
      `SELECT ${DELIVERY_COLUMNS} FROM deliveries WHERE run_id = ? ORDER BY position`,
    ),
    deliveriesOfAction: database.prepare(
      `SELECT ${DELIVERY_COLUMNS} FROM deliveries
        WHERE action_id = ? AND status NOT IN ('draft', 'trial')
        ORDER BY created_at DESC, position LIMIT ?`,
    ),
    history: database.prepare(
      "SELECT 1 FROM deliveries WHERE action_id = ? AND status NOT IN ('trial', 'skipped') LIMIT 1",
    ),
    unsentWork: database.prepare(
      `SELECT 1 FROM deliveries
        WHERE action_id = ? AND status IN ('draft', 'pending', 'sending') LIMIT 1`,
    ),
    keyHolder: database.prepare(
      `SELECT 1 FROM deliveries
        WHERE action_id = ? AND dedupe_key = ? AND status IN (${KEY_HOLDERS})`,
    ),
    changeStatus: database.prepare(
      `UPDATE deliveries SET status = ?, detail = ?, retry_after = ?,
         sent_at = CASE WHEN ? = 'sent' THEN ${NOW} ELSE sent_at END
       WHERE id = ? AND status = ?`,
    ),
    restart: database.prepare(
      `UPDATE deliveries SET status = 'pending', attempts = 0, retry_after = NULL, detail = NULL
        WHERE id = ? AND status = ?`,
    ),
    claimNext: database.prepare(
      `UPDATE deliveries SET status = 'sending', attempts = attempts + 1, retry_after = NULL
        WHERE status = 'pending' AND id = (
          SELECT id FROM deliveries
           WHERE status = 'pending' AND (retry_after IS NULL OR retry_after <= ?)
           ORDER BY created_at, position LIMIT 1)
        RETURNING ${DELIVERY_COLUMNS}`,
    ),
    interrupt: database.prepare(
      "UPDATE deliveries SET status = 'unknown', detail = ? WHERE status = 'sending'",
    ),
  };
}

function readIds(rows: unknown): string[] {
  return (rows as Array<{ id: string }>).map((row) => row.id);
}

function toRun(row: RunRow): DeliveringRun {
  return {
    runId: row.id,
    taskId: row.task_id,
    actionId: row.delivery_action_id,
    limit: Number(row.delivery_limit),
    isTrial: Number(row.is_trial) === 1,
    isSettled: row.settled_at !== null,
    outboxRejections: Number(row.outbox_rejections),
  };
}

function toDelivery(row: DeliveryRow): DeliveryRecord {
  return {
    id: row.id,
    actionId: row.action_id,
    runId: row.run_id,
    position: Number(row.position),
    texts: JSON.parse(row.fields_json) as Record<string, string>,
    files: JSON.parse(row.files_json) as DeliveryFile[],
    rendered: JSON.parse(row.rendered_json) as RenderedMessage,
    dedupeKey: row.dedupe_key,
    status: row.status,
    attempts: Number(row.attempts),
    retryAfter: row.retry_after,
    detail: row.detail,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  };
}
