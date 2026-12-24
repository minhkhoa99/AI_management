import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { AppError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import {
  DELIVERY_ACTION_REPOSITORY,
  DELIVERY_REPOSITORY,
  type DeliveryActionRepository,
  type DeliveryRecord,
  type DeliveryRepository,
} from '../../domain/repositories/delivery.repository';
import {
  DELIVERY_TRANSPORTS,
  type DeliveryOutcome,
  type DeliveryTransport,
} from '../ports/delivery.ports';

/** Waits before trying again an item that certainly was not sent. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];
const DETAIL_MAX_LENGTH = 500;
const INTERRUPTED_DETAIL = 'aiteam tắt khi đang gửi: kiểm tra xem đã đến nơi chưa.';

/**
 * Sends waiting items one after another. An item is marked "sending" on disk before the network
 * is touched, and one whose outcome is not certain is never sent again by itself.
 */
@Injectable()
export class SendDeliveriesUseCase implements OnModuleInit, OnApplicationShutdown {
  private readonly shutdown = new AbortController();
  private currentPass: Promise<void> | null = null;

  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(DELIVERY_TRANSPORTS) private readonly transports: readonly DeliveryTransport[],
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  onModuleInit(): void {
    this.deliveryRepository.markInterruptedDeliveries(INTERRUPTED_DETAIL);
  }

  async onApplicationShutdown(): Promise<void> {
    this.shutdown.abort();
    await this.currentPass;
  }

  /** Never rejects and does not wait: a slow server must not hold the task scheduler. */
  startSending(): void {
    if (this.currentPass !== null || this.shutdown.signal.aborted) return;
    this.currentPass = this.sendWaitingDeliveries()
      .catch((error: unknown) => this.logger.error({ err: error }, 'sending deliveries failed'))
      .finally(() => {
        this.currentPass = null;
      });
  }

  private async sendWaitingDeliveries(): Promise<void> {
    while (!this.shutdown.signal.aborted) {
      const delivery = this.deliveryRepository.claimNextDelivery(new Date().toISOString());
      if (delivery === undefined) return;
      this.recordOutcome(delivery, await this.sendDelivery(delivery));
    }
  }

  private async sendDelivery(delivery: DeliveryRecord): Promise<DeliveryOutcome> {
    const secrets = new Map<string, string>();
    let outcome: DeliveryOutcome;
    try {
      const action = this.actionRepository.findAction(delivery.actionId)?.toState();
      const transport = this.transports.find((one) => one.kind === action?.config.kind);
      if (action === undefined || transport === undefined) {
        return { kind: 'not_sent', retry: false, detail: 'Hành động không còn dùng được.' };
      }
      for (const { name, encryptedValue } of action.secrets) {
        secrets.set(name, this.secretVault.decryptSecret(encryptedValue));
      }
      outcome = await transport.sendDelivery(
        {
          deliveryId: delivery.id,
          config: action.config,
          rendered: delivery.rendered,
          texts: delivery.texts,
          files: delivery.files,
          secrets,
        },
        this.shutdown.signal,
      );
    } catch (error) {
      // An AppError is raised while the message is put together, before anything is sent.
      if (error instanceof AppError) {
        outcome = { kind: 'not_sent', retry: false, detail: error.message };
      } else {
        this.logger.warn({ err: error, deliveryId: delivery.id }, 'delivery transport failed');
        outcome = { kind: 'unknown', detail: 'Lỗi không xác định khi gửi (xem log).' };
      }
    }
    return { ...outcome, detail: cleanDetail(outcome.detail, secrets) };
  }

  private recordOutcome(delivery: DeliveryRecord, outcome: DeliveryOutcome): void {
    const retryDelay =
      outcome.kind === 'not_sent' && outcome.retry
        ? RETRY_DELAYS_MS[delivery.attempts - 1]
        : undefined;
    const status =
      outcome.kind === 'not_sent'
        ? retryDelay === undefined
          ? 'failed'
          : 'pending'
        : outcome.kind;
    this.deliveryRepository.changeStatus(delivery.id, 'sending', {
      status,
      detail: outcome.detail,
      retryAfter: retryDelay === undefined ? null : new Date(Date.now() + retryDelay).toISOString(),
    });
    // Ids only: never the content, the recipient or the answer.
    this.logger.info(
      { deliveryId: delivery.id, actionId: delivery.actionId, status, attempt: delivery.attempts },
      'delivery finished',
    );
  }
}

/** Servers and scripts may echo what they were sent: secrets are blanked out before storing. */
function cleanDetail(detail: string, secrets: ReadonlyMap<string, string>): string {
  let cleaned = detail;
  for (const secret of secrets.values()) {
    for (const form of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]) {
      cleaned = cleaned.replaceAll(form, '••••');
    }
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX_LENGTH);
}
