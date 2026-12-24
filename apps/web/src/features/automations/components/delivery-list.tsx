'use client';

import { Fragment } from 'react';
import type { Delivery } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import {
  buildDeliveryFileUrl,
  type DeliverySource,
  loadDeliveries,
  resolveDelivery,
} from '../automations-api';
import { DELIVERY_STATUS_LABELS, formatMoment } from '../schedule-labels';
import styles from './automations.module.css';

/** Items exactly as they are (or would be) sent. Agent text: always plain text, never HTML. */
export function DeliveryList({ source }: { source: DeliverySource }) {
  const deliveries = useApiQuery(`deliveries:${source.kind}:${source.id}`, () =>
    loadDeliveries(source),
  );
  useEventStream('/api/stream/workspace', (updates) => {
    if (updates.some(({ type }) => type === 'schedule.changed')) deliveries.reload();
  });
  if (deliveries.status === 'loading') return <p className={styles.mutedText}>Đang tải…</p>;
  if (deliveries.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: deliveries.error }} />;
  }
  if (deliveries.result.length === 0) return <p className={styles.mutedText}>Chưa có mục nào.</p>;
  return (
    <ul className={styles.deliveryList} aria-label="Các mục gửi">
      {deliveries.result.map((delivery) => (
        <DeliveryItem key={delivery.id} delivery={delivery} />
      ))}
    </ul>
  );
}

function DeliveryItem({ delivery }: { delivery: Delivery }) {
  const { outcome, isPending, performAction } = useActionOutcome();
  const { status } = delivery;
  return (
    <li className={styles.delivery}>
      <strong className={status === 'unknown' || status === 'failed' ? styles.problem : undefined}>
        {delivery.actionName} · {DELIVERY_STATUS_LABELS[status]}
        {delivery.sentAt === null ? '' : ` lúc ${formatMoment(delivery.sentAt)}`}
      </strong>
      {delivery.isDuplicate && (
        <span className={styles.problem}>Trùng với mục khác: sẽ bị bỏ qua, không gửi.</span>
      )}
      <dl className={styles.previewLines}>
        {delivery.preview.map((line, index) => (
          <PreviewLine key={index} label={line.label} text={line.text} />
        ))}
      </dl>
      {delivery.files.map((file) => (
        <Fragment key={file.field}>
          {/\.(mp4|m4v|mov|webm|mkv)$/i.test(file.fileName) && (
            <video
              controls
              preload="metadata"
              className={styles.video}
              src={buildDeliveryFileUrl(delivery.id, file.field)}
            />
          )}
          <a href={buildDeliveryFileUrl(delivery.id, file.field)} download>
            {file.fileName} ({Math.max(1, Math.round(file.size / 1024))} KB)
          </a>
        </Fragment>
      ))}
      {delivery.detail !== null && <span className={styles.mutedText}>{delivery.detail}</span>}
      {delivery.retryAfter !== null && (
        <span className={styles.mutedText}>Thử lại lúc {formatMoment(delivery.retryAfter)}</span>
      )}
      {status === 'unknown' && (
        <span className={styles.problem}>
          Không rõ đã đến nơi chưa. Kiểm tra bên nhận trước: gửi lại có thể thành hai lần.
        </span>
      )}
      <StatusNotice outcome={outcome} />
      {(status === 'unknown' || status === 'failed') && (
        <div className={controlStyles.buttonRow}>
          {status === 'unknown' && (
            <button
              type="button"
              className={controlStyles.primaryButton}
              disabled={isPending}
              onClick={() =>
                void performAction(
                  () => resolveDelivery(delivery.id, 'mark_sent'),
                  () => null,
                )
              }
            >
              Đã gửi rồi
            </button>
          )}
          <button
            type="button"
            className={controlStyles.secondaryButton}
            disabled={isPending}
            onClick={() =>
              void performAction(
                () => resolveDelivery(delivery.id, 'send_again'),
                () => null,
              )
            }
          >
            Gửi lại
          </button>
        </div>
      )}
    </li>
  );
}

function PreviewLine({ label, text }: Delivery['preview'][number]) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{text}</dd>
    </>
  );
}
