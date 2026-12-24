import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_RUNNER,
  type TransactionRunner,
} from '../../../../shared/database/transaction-runner';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  DELIVERY_REPOSITORY,
  type DeliveringRun,
  type DeliveryRepository,
} from '../../domain/repositories/delivery.repository';
import { OUTBOX_FILES, type OutboxFiles } from '../ports/delivery.ports';

/**
 * Decides once per run, when its task succeeded, what is sent: duplicates and items over the
 * limit are skipped, the rest takes its key and waits to be sent. Everything is read from the
 * database, so a run whose task succeeded just before the app stopped is decided after a restart.
 */
@Injectable()
export class SettleDeliveriesUseCase {
  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
    @Inject(TRANSACTION_RUNNER) private readonly transactionRunner: TransactionRunner,
    @Inject(OUTBOX_FILES) private readonly outboxFiles: OutboxFiles,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  settleFinishedRuns(): void {
    for (const scheduleRun of this.deliveryRepository.listRunsToSettle()) {
      this.transactionRunner.runInTransaction(() => this.settleRun(scheduleRun));
      this.logger.info(
        { runId: scheduleRun.runId, taskId: scheduleRun.taskId },
        'run deliveries settled',
      );
    }
    this.outboxFiles.removeDeliveryFiles(this.deliveryRepository.deleteAbandonedDrafts());
  }

  private settleRun(scheduleRun: DeliveringRun): void {
    let accepted = 0;
    for (const delivery of this.deliveryRepository.listDeliveriesOfRun(scheduleRun.runId)) {
      if (delivery.status !== 'draft') continue;
      const skipReason = this.deliveryRepository.isKeyHeld(delivery.actionId, delivery.dedupeKey)
        ? 'Trùng với mục đã gửi'
        : accepted >= scheduleRun.limit
          ? `Vượt giới hạn ${scheduleRun.limit} mục mỗi lần chạy`
          : null;
      this.deliveryRepository.changeStatus(delivery.id, 'draft', {
        status: skipReason === null ? 'pending' : 'skipped',
        detail: skipReason,
      });
      if (skipReason === null) accepted += 1;
    }
    this.deliveryRepository.markRunSettled(scheduleRun.runId);
  }
}
