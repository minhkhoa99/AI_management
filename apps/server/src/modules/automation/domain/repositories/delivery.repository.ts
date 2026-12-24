import type { DeliveryStatus } from '@aiteam/contracts';
import type { DeliveryAction } from '../entities/delivery-action';
import type { RenderedMessage } from '../rendered-message';

export const DELIVERY_ACTION_REPOSITORY = Symbol('DELIVERY_ACTION_REPOSITORY');
export const DELIVERY_REPOSITORY = Symbol('DELIVERY_REPOSITORY');

export interface DeliveryActionRepository {
  insertAction(action: DeliveryAction): void;
  updateAction(action: DeliveryAction): void;
  /** Archived ones too: history still names them. */
  findAction(actionId: string): DeliveryAction | undefined;
  /** Not archived, oldest first. */
  listActions(): DeliveryAction[];
  /** Titles of the schedules that send through it. */
  listScheduleTitles(actionId: string): string[];
}

/** A file of an item, copied out of the worktree when the agent finished. */
export interface DeliveryFile {
  field: string;
  fileName: string;
  size: number;
  sha256: string;
  /** Absolute path of the platform's copy. */
  storedPath: string;
}

export interface NewDelivery {
  id: string;
  actionId: string;
  runId: string;
  position: number;
  texts: Record<string, string>;
  files: DeliveryFile[];
  rendered: RenderedMessage;
  dedupeKey: string;
  status: Extract<DeliveryStatus, 'draft' | 'trial'>;
}

export interface DeliveryRecord extends Omit<NewDelivery, 'runId' | 'status'> {
  runId: string | null;
  status: DeliveryStatus;
  attempts: number;
  retryAfter: string | null;
  detail: string | null;
  createdAt: string;
  sentAt: string | null;
}

/** What a run sends, as it was configured when the run started. */
export interface DeliveringRun {
  runId: string;
  taskId: string;
  actionId: string;
  limit: number;
  isTrial: boolean;
  /** The run already decided what to send. */
  isSettled: boolean;
  outboxRejections: number;
}

export interface DeliveryRepository {
  findDeliveringRun(taskId: string): DeliveringRun | undefined;
  /** Runs whose task succeeded and that have not decided what to send. */
  listRunsToSettle(): DeliveringRun[];
  /** A run that will still decide what to send, through this action or of this schedule. */
  hasOpenRun(owner: { actionId: string } | { scheduleId: string }): boolean;
  /** true only for the first turn of the run that writes the outbox. */
  openOutbox(taskId: string): boolean;
  markRunSettled(runId: string): void;
  recordOutboxRejections(runId: string, rejections: number): void;

  /** Replaces what an earlier turn of the run wrote; returns the ids that are gone. */
  replaceUnsentDeliveries(runId: string, deliveries: readonly NewDelivery[]): string[];
  /** Drafts whose task or schedule was deleted can never be sent; returns the ids. */
  deleteAbandonedDrafts(): string[];
  findDelivery(deliveryId: string): DeliveryRecord | undefined;
  listDeliveriesOfRun(runId: string): DeliveryRecord[];
  /** Newest first, without drafts and trials. */
  listDeliveriesOfAction(actionId: string, limit: number): DeliveryRecord[];
  /** Items exist whose duplicate key counts, or will once they are sent. */
  hasHistory(actionId: string): boolean;
  hasUnsentWork(actionId: string): boolean;
  isKeyHeld(actionId: string, dedupeKey: string): boolean;

  /** Changes the status only if it is still `from` (another change wins); false otherwise. */
  changeStatus(
    deliveryId: string,
    from: DeliveryStatus,
    change: { status: DeliveryStatus; detail: string | null; retryAfter?: string | null },
  ): boolean;
  /** The user asked to send again: the attempts start over. */
  restartDelivery(deliveryId: string, from: DeliveryStatus): boolean;
  /** Marks the next item that may be sent now as "sending" and returns it. */
  claimNextDelivery(nowIso: string): DeliveryRecord | undefined;
  /** After a restart: what was being sent may or may not have arrived. */
  markInterruptedDeliveries(detail: string): void;
}
