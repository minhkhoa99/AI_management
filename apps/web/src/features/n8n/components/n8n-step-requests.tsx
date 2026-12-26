'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { DecideN8nStepRequest, N8nRequestStatus, N8nStepRequest } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { decideN8nStepRequest, loadN8nStepRequests } from '../n8n-api';
import { describeRequestStatus } from '../n8n-labels';
import styles from './n8n.module.css';
import { StepResult } from './step-result';

function useStepRequests(connectionId: string, flowId?: string) {
  const requests = useApiQuery(`n8n-requests:${connectionId}:${flowId ?? ''}`, () =>
    loadN8nStepRequests(connectionId, flowId),
  );
  useEventStream('/api/stream/workspace', (updates) => {
    if (updates.some(({ type }) => type === 'n8n_request.changed')) requests.reload();
  });
  return requests;
}

/** Unfinished work of the server; also shown while n8n cannot be reached. */
export function OpenRequests({ connectionId }: { connectionId: string }) {
  const requests = useStepRequests(connectionId);
  if (requests.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: requests.error }} />;
  }
  if (requests.status === 'loading' || requests.result.length === 0) return null;
  return (
    <section className={`${controlStyles.panel} ${styles.card}`} aria-label="Việc chưa trả kết quả">
      <h2 className={controlStyles.panelTitle}>Việc chưa trả kết quả</h2>
      {requests.result.map((request) => (
        <RequestCard key={request.id} request={request} />
      ))}
    </section>
  );
}

/** The latest work of one flow. */
export function FlowRequests({ connectionId, flowId }: { connectionId: string; flowId: string }) {
  const requests = useStepRequests(connectionId, flowId);
  if (requests.status === 'loading') return <p className={styles.muted}>Đang tải…</p>;
  if (requests.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: requests.error }} />;
  }
  if (requests.result.length === 0) {
    return <p className={styles.muted}>Luồng này chưa giao việc nào.</p>;
  }
  return requests.result.map((request) => <RequestCard key={request.id} request={request} />);
}

/** Input and result may hold text of strangers: always shown as plain text. */
function RequestCard({ request }: { request: N8nStepRequest }) {
  const { id, status, stepName, createdAt, input, result, problem, task } = request;
  const isWaiting = status === 'waiting_approval';
  return (
    <article className={styles.request} aria-label={`Việc ${stepName}`}>
      <div className={styles.header}>
        <strong>{stepName}</strong>
        <span className={styles.muted}>
          {describeRequestStatus(status)} · {new Date(createdAt).toLocaleString('vi-VN')}
        </span>
      </div>
      {problem !== null && <p className={styles.warning}>{problem}</p>}
      <details>
        <summary>Dữ liệu luồng đưa vào</summary>
        <pre>{input === '' ? '(trống)' : input}</pre>
      </details>
      {result !== null && <StepResult result={result} isOpen={isWaiting} />}
      {task !== null && (
        <Link href={`/tasks/?task=${encodeURIComponent(task.id)}`}>Mở task {task.code}</Link>
      )}
      {(isWaiting || status === 'received' || status === 'returning') && (
        <RequestDecision key={status} requestId={id} status={status} />
      )}
    </article>
  );
}

function RequestDecision({ requestId, status }: { requestId: string; status: N8nRequestStatus }) {
  const isWaiting = status === 'waiting_approval';
  const [note, setNote] = useState('');
  const [confirmsSkip, setConfirmsSkip] = useState(false);
  const { outcome, isPending, performAction } = useActionOutcome();
  const decide = (decision: DecideN8nStepRequest['decision']) =>
    void performAction(
      () => decideN8nStepRequest(requestId, { decision, note: note.trim() }),
      () => null,
    );
  return (
    <>
      {isWaiting && (
        <label className={controlStyles.field}>
          Góp ý cho AI (cần có khi bảo làm lại)
          <input
            type="text"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
            className={controlStyles.fieldInput}
          />
        </label>
      )}
      <StatusNotice outcome={outcome} />
      <div className={controlStyles.buttonRow}>
        {isWaiting && (
          <>
            <button
              type="button"
              className={controlStyles.primaryButton}
              disabled={isPending}
              onClick={() => decide('approve')}
            >
              Duyệt và trả về n8n
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              disabled={isPending || note.trim() === ''}
              onClick={() => decide('redo')}
            >
              Làm lại
            </button>
          </>
        )}
        <button
          type="button"
          className={controlStyles.dangerButton}
          aria-expanded={confirmsSkip}
          disabled={isPending}
          onClick={() => setConfirmsSkip(!confirmsSkip)}
        >
          Bỏ bước này…
        </button>
      </div>
      {confirmsSkip && (
        <div role="group" aria-label="Xác nhận bỏ bước" className={controlStyles.buttonRow}>
          <span className={styles.muted}>
            {status === 'returning'
              ? 'aiteam sẽ không gửi kết quả nữa. Lần chạy trên n8n có thể đứng chờ mãi, khi đó hãy dừng nó trong n8n.'
              : 'Luồng nhận kết quả lỗi và chạy tiếp. Không hoàn tác được.'}
          </span>
          <button
            type="button"
            className={controlStyles.dangerButton}
            disabled={isPending}
            onClick={() => decide('skip')}
          >
            Bỏ
          </button>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            onClick={() => setConfirmsSkip(false)}
          >
            Giữ lại
          </button>
        </div>
      )}
    </>
  );
}
