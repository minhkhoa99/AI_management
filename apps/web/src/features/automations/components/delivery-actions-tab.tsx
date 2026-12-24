'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { DeliveryAction } from '@aiteam/contracts';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { deleteDeliveryAction, startYoutubeConnection } from '../automations-api';
import { ACTION_KIND_LABELS } from '../schedule-labels';
import styles from './automations.module.css';
import { DeliveryList } from './delivery-list';

/** Loaded when opened: a large form most visits never need. */
const DeliveryActionForm = dynamic(() =>
  import('./delivery-action-form').then((loaded) => loaded.DeliveryActionForm),
);

/** What the platform may send for the schedules, configured by the user. */
export function DeliveryActionsTab({ actions }: { actions: readonly DeliveryAction[] }) {
  /** undefined: form closed; null: new action. */
  const [editedAction, setEditedAction] = useState<DeliveryAction | null | undefined>(undefined);
  return (
    <>
      <div className={styles.toolbar}>
        <p className={styles.mutedText}>
          Agent chỉ viết nội dung. Gửi đi đâu, bằng tài khoản nào do bạn đặt ở đây, agent không
          thấy.
        </p>
        <button
          type="button"
          className={controlStyles.primaryButton}
          onClick={() => setEditedAction(null)}
        >
          Tạo hành động
        </button>
      </div>
      {editedAction !== undefined && (
        <DeliveryActionForm
          key={editedAction?.id ?? 'new'}
          editedAction={editedAction}
          onClose={() => setEditedAction(undefined)}
        />
      )}
      {actions.length === 0 && editedAction === undefined && (
        <section className={controlStyles.panel} aria-label="Chưa có hành động">
          <h2 className={controlStyles.panelTitle}>Chưa có hành động</h2>
          <p className={styles.mutedText}>
            Ví dụ: đăng bài qua API của trang, gửi email ứng tuyển, chạy script riêng của bạn.
          </p>
        </section>
      )}
      <div className={styles.list}>
        {actions.map((action) => (
          <ActionCard key={action.id} action={action} onEdit={() => setEditedAction(action)} />
        ))}
      </div>
    </>
  );
}

function ActionCard({ action, onEdit }: { action: DeliveryAction; onEdit: () => void }) {
  const [showsHistory, setShowsHistory] = useState(false);
  const [confirmsDeletion, setConfirmsDeletion] = useState(false);
  const { outcome, isPending, performAction } = useActionOutcome();
  const [signInUrl, setSignInUrl] = useState<string | null>(null);
  return (
    <section className={controlStyles.panel} aria-label={`Hành động ${action.name}`}>
      <h2 className={controlStyles.panelTitle}>{action.name}</h2>
      <p className={styles.mutedText}>
        {ACTION_KIND_LABELS[action.config.kind]} · Chống trùng theo{' '}
        {action.dedupeFields.length === 0 ? 'toàn bộ nội dung' : action.dedupeFields.join(' + ')} ·{' '}
        {action.usedBy.length === 0
          ? 'Chưa lịch nào dùng'
          : `Lịch đang dùng: ${action.usedBy.join(', ')}`}
      </p>
      {action.config.kind === 'youtube' && (
        <div className={controlStyles.buttonRow}>
          <span className={action.accountLabel === null ? styles.problem : styles.mutedText}>
            {action.accountLabel === null
              ? 'Chưa kết nối kênh nào nên chưa tải lên được.'
              : `Kênh: ${action.accountLabel}`}
          </span>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            disabled={isPending}
            onClick={() =>
              void performAction(startYoutubeConnection.bind(null, action.id), (started) => {
                setSignInUrl(started.signInUrl);
                return null;
              })
            }
          >
            {action.accountLabel === null ? 'Kết nối' : 'Kết nối lại'}
          </button>
          {signInUrl !== null && (
            <a
              href={signInUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setSignInUrl(null)}
            >
              Mở trang đăng nhập Google (hiệu lực 5 phút)
            </a>
          )}
        </div>
      )}
      <StatusNotice outcome={outcome} />
      <div className={controlStyles.buttonRow}>
        {confirmsDeletion ? (
          <>
            <span className={styles.mutedText}>Xoá hành động và các bí mật đã lưu?</span>
            <button
              type="button"
              className={controlStyles.dangerButton}
              disabled={isPending}
              onClick={() =>
                void performAction(
                  () => deleteDeliveryAction(action.id),
                  () => null,
                )
              }
            >
              Xoá hành động
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              onClick={() => setConfirmsDeletion(false)}
            >
              Huỷ
            </button>
          </>
        ) : (
          <>
            <button type="button" className={controlStyles.secondaryButton} onClick={onEdit}>
              Sửa
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              aria-expanded={showsHistory}
              onClick={() => setShowsHistory(!showsHistory)}
            >
              {showsHistory ? 'Ẩn lịch sử' : 'Lịch sử gửi'}
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              onClick={() => setConfirmsDeletion(true)}
            >
              Xoá
            </button>
          </>
        )}
      </div>
      {showsHistory && <DeliveryList source={{ kind: 'action', id: action.id }} />}
    </section>
  );
}
