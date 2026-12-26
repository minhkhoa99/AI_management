'use client';

import { useState } from 'react';
import type { Department, N8nStep } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { PROVIDER_PRESENTATION } from '../../organization/organization-labels';
import { deleteN8nStep, loadN8nSteps } from '../n8n-api';
import { N8nStepForm } from './n8n-step-form';
import styles from './n8n.module.css';

/** "Bước việc" of /automations: work that flows on n8n may hand to aiteam. */
export function N8nStepsTab({ departments }: { departments: readonly Department[] }) {
  const steps = useApiQuery('n8n-steps', loadN8nSteps);
  /** undefined: form closed; null: new step. */
  const [editedStep, setEditedStep] = useState<N8nStep | null | undefined>(undefined);
  useEventStream('/api/stream/workspace', (updates) => {
    if (updates.some(({ type }) => type === 'n8n_request.changed')) steps.reload();
  });

  return (
    <div className={styles.stack}>
      <div className={styles.header}>
        <p className={styles.muted}>
          Phần việc luồng n8n giao cho phòng ban hoặc AI. Sao chép bước rồi dán (Ctrl+V) vào luồng
          trong n8n. Các bước việc trong một lần chạy làm lần lượt, không song song.
        </p>
        <button
          type="button"
          className={controlStyles.primaryButton}
          onClick={() => setEditedStep(null)}
        >
          Tạo bước việc
        </button>
      </div>
      {editedStep !== undefined && (
        <N8nStepForm
          key={editedStep?.id ?? 'new'}
          editedStep={editedStep}
          onClose={() => setEditedStep(undefined)}
        />
      )}
      {steps.status === 'loading' && <p className={styles.muted}>Đang tải bước việc…</p>}
      {steps.status === 'error' && <StatusNotice outcome={{ tone: 'error', error: steps.error }} />}
      {steps.status === 'success' && steps.result.length === 0 && editedStep === undefined && (
        <section className={controlStyles.panel} aria-label="Chưa có bước việc">
          <h2 className={controlStyles.panelTitle}>Chưa có bước việc</h2>
          <p className={styles.muted}>
            Ví dụ: AI đọc email và phân loại, hoặc phòng Content viết bài từ một dòng trong Google
            Sheets.
          </p>
        </section>
      )}
      {steps.status === 'success' &&
        steps.result.map((step) => (
          <StepCard
            key={step.id}
            step={step}
            departments={departments}
            onEdit={() => setEditedStep(step)}
            onDeleted={() => {
              if (editedStep?.id === step.id) setEditedStep(undefined);
            }}
          />
        ))}
    </div>
  );
}

function StepCard({
  step,
  departments,
  onEdit,
  onDeleted,
}: {
  step: N8nStep;
  departments: readonly Department[];
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [confirmsDeletion, setConfirmsDeletion] = useState(false);
  const { outcome, isPending, performAction } = useActionOutcome();
  const { runner } = step;
  const worker =
    runner.kind === 'department'
      ? `Phòng ${departments.find(({ id }) => id === runner.task.departmentId)?.name ?? ''}`
      : `AI độc lập (${PROVIDER_PRESENTATION[runner.provider].label}${runner.model === undefined ? '' : `, ${runner.model}`})`;

  const removeStep = async () => {
    const removed = await performAction(
      () => deleteN8nStep(step.id).then(() => true),
      () => null,
    );
    if (removed === true) onDeleted();
  };

  return (
    <article className={`${controlStyles.panel} ${styles.card}`} aria-label={step.name}>
      <strong>{step.name}</strong>
      <p className={styles.muted}>
        {worker} · {step.reviewPolicy === 'final_review' ? 'Chờ tôi duyệt' : 'Tự động hoàn toàn'} ·
        tối đa {step.dailyLimit} việc mỗi ngày
      </p>
      {step.problem !== null && <p className={styles.warning}>{step.problem}</p>}
      <StatusNotice outcome={outcome} />
      <div className={controlStyles.buttonRow}>
        {confirmsDeletion ? (
          <>
            <span className={styles.muted}>
              Xoá bước việc? Luồng còn dùng bước này sẽ nhận kết quả lỗi.
            </span>
            <button
              type="button"
              className={controlStyles.dangerButton}
              disabled={isPending}
              onClick={() => void removeStep()}
            >
              Xoá bước việc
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
            <button
              type="button"
              className={controlStyles.primaryButton}
              disabled={isPending}
              onClick={() =>
                void performAction(
                  () => navigator.clipboard.writeText(step.clipboard),
                  () => 'Đã sao chép. Bấm vào nền luồng trong n8n rồi Ctrl+V, nối dây vào và ra.',
                )
              }
            >
              Sao chép bước
            </button>
            <button type="button" className={controlStyles.secondaryButton} onClick={onEdit}>
              Sửa
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              onClick={() => setConfirmsDeletion(true)}
            >
              Xoá…
            </button>
          </>
        )}
      </div>
    </article>
  );
}
