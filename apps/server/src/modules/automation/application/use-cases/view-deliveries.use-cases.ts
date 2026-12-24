import { Inject, Injectable } from '@nestjs/common';
import type { Delivery, ResolveDeliveryRequest } from '@aiteam/contracts';
import { splitActionUrl } from '@aiteam/contracts';
import {
  TRANSACTION_RUNNER,
  type TransactionRunner,
} from '../../../../shared/database/transaction-runner';
import { ConflictError, NotFoundError } from '../../../../shared/errors/app-error';
import type { DeliveryActionState } from '../../domain/entities/delivery-action';
import { mapJsonStrings, maskSecrets } from '../../domain/rendered-message';
import {
  DELIVERY_ACTION_REPOSITORY,
  DELIVERY_REPOSITORY,
  type DeliveryActionRepository,
  type DeliveryFile,
  type DeliveryRecord,
  type DeliveryRepository,
} from '../../domain/repositories/delivery.repository';
import { requireDelivery, requireUsableAction } from './delivery-lookup';

const ACTION_HISTORY_LIMIT = 100;

/** The items of one run, or what was sent through one action (also after its runs are gone). */
@Injectable()
export class ListDeliveriesUseCase {
  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
  ) {}

  listRunDeliveries(runId: string): Delivery[] {
    return this.presentDeliveries(this.deliveryRepository.listDeliveriesOfRun(runId));
  }

  listActionDeliveries(actionId: string): Delivery[] {
    return this.presentDeliveries(
      this.deliveryRepository.listDeliveriesOfAction(actionId, ACTION_HISTORY_LIMIT),
    );
  }

  presentDeliveries(records: readonly DeliveryRecord[]): Delivery[] {
    const seenKeys = new Set<string>();
    return records.map((record) => {
      const isDuplicate =
        ['draft', 'trial'].includes(record.status) &&
        (seenKeys.has(record.dedupeKey) ||
          this.deliveryRepository.isKeyHeld(record.actionId, record.dedupeKey));
      seenKeys.add(record.dedupeKey);
      const action = this.actionRepository.findAction(record.actionId)?.toState();
      return {
        id: record.id,
        actionId: record.actionId,
        actionName: action?.name ?? '',
        status: record.status,
        isDuplicate,
        preview: action === undefined ? [] : describeMessage(record, action),
        files: record.files.map(({ field, fileName, size }) => ({ field, fileName, size })),
        detail: record.detail,
        attempts: record.attempts,
        retryAfter: record.retryAfter,
        createdAt: record.createdAt,
        sentAt: record.sentAt,
      };
    });
  }
}

/** "Đã gửi rồi" / "Gửi lại": only for items the platform does not touch by itself any more. */
@Injectable()
export class ResolveDeliveryUseCase {
  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(TRANSACTION_RUNNER) private readonly transactionRunner: TransactionRunner,
    private readonly listDeliveriesUseCase: ListDeliveriesUseCase,
  ) {}

  resolveDelivery(deliveryId: string, request: ResolveDeliveryRequest): Delivery {
    this.transactionRunner.runInTransaction(() => {
      const delivery = requireDelivery(this.deliveryRepository, deliveryId);
      const isUnknown = delivery.status === 'unknown';
      if (!isUnknown && !(delivery.status === 'failed' && request.resolution === 'send_again')) {
        throw new ConflictError('Mục này không cần xử lý.', { code: 'DELIVERY_NOT_RESOLVABLE' });
      }
      if (request.resolution === 'mark_sent') {
        this.deliveryRepository.changeStatus(deliveryId, 'unknown', {
          status: 'sent',
          detail: 'Bạn xác nhận đã gửi.',
        });
        return;
      }
      // Refused for a deleted action: its secrets are gone too.
      requireUsableAction(this.actionRepository, delivery.actionId);
      // An unknown item still holds its own key; a failed one gave it back.
      if (!isUnknown && this.deliveryRepository.isKeyHeld(delivery.actionId, delivery.dedupeKey)) {
        throw new ConflictError('Mục khác cùng khoá chống trùng đã được gửi.', {
          code: 'DELIVERY_DUPLICATE',
        });
      }
      this.deliveryRepository.restartDelivery(deliveryId, delivery.status);
    });
    const [presented] = this.listDeliveriesUseCase.presentDeliveries([
      requireDelivery(this.deliveryRepository, deliveryId),
    ]);
    if (presented === undefined) throw new Error('delivery not presented');
    return presented;
  }
}

@Injectable()
export class FindDeliveryFileUseCase {
  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
  ) {}

  findDeliveryFile(deliveryId: string, field: string): DeliveryFile {
    const file = requireDelivery(this.deliveryRepository, deliveryId).files.find(
      (candidate) => candidate.field === field,
    );
    if (file === undefined) {
      throw new NotFoundError('Không tìm thấy file.', { code: 'DELIVERY_FILE_NOT_FOUND' });
    }
    return file;
  }
}

const PRIVACY_LABELS = {
  private: 'Riêng tư',
  unlisted: 'Không công khai (ai có link đều xem được)',
  public: 'Công khai',
} as const;

function describeMessage(
  { rendered, texts }: DeliveryRecord,
  { config }: DeliveryActionState,
): Delivery['preview'] {
  const mask = (label: string, text: string) => ({ label, text: maskSecrets(text) });
  if (rendered.kind === 'email' && config.kind === 'email') {
    return [
      mask('Từ', config.fromName === '' ? config.from : `${config.fromName} <${config.from}>`),
      mask('Đến', rendered.to.join(', ')),
      mask('Tiêu đề', rendered.subject),
      mask('Nội dung', rendered.text),
    ];
  }
  if (rendered.kind === 'http' && config.kind === 'http') {
    const { body } = rendered;
    const origin = splitActionUrl(config.url)?.origin ?? '';
    return [
      mask('Yêu cầu', `${rendered.method} ${origin}${rendered.pathAndQuery}`),
      ...rendered.headers.map(({ name, value }) => mask(name, value)),
      ...(body.kind === 'json'
        ? [mask('Thân JSON', JSON.stringify(mapJsonStrings(body.value, maskSecrets), null, 2))]
        : []),
      ...(body.kind === 'form' ? body.fields.map(({ name, value }) => mask(name, value)) : []),
      ...(body.kind === 'multipart'
        ? body.fields.map(({ name, value, fileField }) =>
            mask(name, fileField === null ? value : `[file ${fileField}]`),
          )
        : []),
    ];
  }
  if (rendered.kind === 'youtube') {
    return [
      mask('Tiêu đề', rendered.title),
      mask('Mô tả', rendered.description),
      mask('Thẻ', rendered.tags.join(', ')),
      mask('Hiển thị', PRIVACY_LABELS[rendered.privacyStatus]),
      mask('Khai báo nội dung AI', rendered.containsSyntheticMedia ? 'Có' : 'Không'),
      mask('Dành cho trẻ em', rendered.madeForKids ? 'Có' : 'Không'),
    ];
  }
  return [
    ...(config.kind === 'command' ? [mask('Lệnh', config.command)] : []),
    ...Object.entries(texts).map(([name, value]) => mask(name, value)),
  ];
}
