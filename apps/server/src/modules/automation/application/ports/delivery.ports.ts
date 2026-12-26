import type { DeliveryActionConfig, DeliveryActionKind } from '@aiteam/contracts';
import type { DeliveryFile } from '../../domain/repositories/delivery.repository';
import type { RenderedMessage } from '../../domain/rendered-message';

export const OUTBOX_FILES = Symbol('OUTBOX_FILES');
export const DELIVERY_TRANSPORTS = Symbol('DELIVERY_TRANSPORTS');

/** Files an agent left in its worktree (untrusted), and the platform's copies of them. */
export interface OutboxFiles {
  /** A file of .aiteam-outbox/ (relative to the agent's folder); null when there is none. */
  readOutboxFile(worktreePath: string, workDirectory: string, relativePath: string): string | null;
  /** Copies a regular file inside the worktree to the delivery's folder. */
  copyFile(input: {
    worktreePath: string;
    workDirectory: string;
    /** As the agent wrote it. */
    reportedPath: string;
    maxBytes: number;
    deliveryId: string;
    field: string;
  }): Promise<DeliveryFile>;
  removeDeliveryFiles(deliveryIds: readonly string[]): void;
}

export interface OutgoingDelivery {
  deliveryId: string;
  config: DeliveryActionConfig;
  rendered: RenderedMessage;
  texts: Readonly<Record<string, string>>;
  files: readonly DeliveryFile[];
  secrets: ReadonlyMap<string, string>;
}

/**
 * not_sent: certain that nothing arrived (`retry`: worth trying again by itself).
 * unknown: it may have arrived, so only the user decides what happens next.
 */
export type DeliveryOutcome =
  | { kind: 'sent'; detail: string }
  | { kind: 'not_sent'; retry: boolean; detail: string }
  | { kind: 'unknown'; detail: string };

export interface DeliveryTransport {
  readonly kind: DeliveryActionKind;
  /** Resolves with the outcome; a rejection counts as unknown. */
  sendDelivery(delivery: OutgoingDelivery, signal: AbortSignal): Promise<DeliveryOutcome>;
}
