'use client';

import { type FormEvent, useState } from 'react';
import { type N8nConnection, saveN8nConnectionRequestSchema } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import {
  checkN8nConnection,
  deleteN8nConnection,
  loadN8nConnections,
  saveN8nConnection,
} from '../n8n-api';
import styles from './n8n.module.css';

const KEY_SCOPES =
  'workflow:list, workflow:read, workflow:create, workflow:activate, workflow:deactivate, execution:list, execution:read';

/** The part of /settings that keeps the user's n8n servers. */
export function N8nConnectionsSection({ sectionClassName }: { sectionClassName: string }) {
  const connections = useApiQuery('n8n-connections', loadN8nConnections);
  /** undefined: form closed; null: new connection. */
  const [edited, setEdited] = useState<N8nConnection | null | undefined>(undefined);

  return (
    <section aria-labelledby="n8n-heading" className={sectionClassName}>
      <div className={styles.header}>
        <div>
          <h2 id="n8n-heading" className={controlStyles.panelTitle}>
            Kết nối n8n
          </h2>
          <p className={styles.muted}>
            n8n chạy trên máy này hoặc n8n cloud. Luồng của bạn hiện ở Tự động hoá → Luồng n8n.
          </p>
        </div>
        <button
          type="button"
          className={controlStyles.primaryButton}
          onClick={() => setEdited(null)}
        >
          Thêm n8n
        </button>
      </div>
      {edited !== undefined && (
        <ConnectionForm
          key={edited?.id ?? 'new'}
          connection={edited}
          onClose={() => setEdited(undefined)}
        />
      )}
      {connections.status === 'error' && (
        <StatusNotice outcome={{ tone: 'error', error: connections.error }} />
      )}
      {connections.status === 'success' &&
        connections.result.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            onEdit={() => setEdited(connection)}
            onDeleted={() => {
              if (edited?.id === connection.id) setEdited(undefined);
            }}
          />
        ))}
    </section>
  );
}

function ConnectionRow({
  connection,
  onEdit,
  onDeleted,
}: {
  connection: N8nConnection;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const { outcome, isPending, performAction } = useActionOutcome();

  const checkConnection = () =>
    performAction(
      async () => {
        const { ok, problem } = await checkN8nConnection(connection.id);
        if (!ok) throw new Error(problem ?? 'Không dùng được kết nối này.');
      },
      () => 'Kết nối được. API key dùng được.',
    );
  const removeConnection = async () => {
    const removed = await performAction(
      () => deleteN8nConnection(connection.id).then(() => true),
      () => null,
    );
    if (removed === true) onDeleted();
  };

  return (
    <article aria-label={connection.name} className={styles.card}>
      <div className={styles.header}>
        <div>
          <strong>{connection.name}</strong>
          <p className={styles.muted}>
            {connection.baseUrl}
            {connection.keyHint === null ? '' : ` · key …${connection.keyHint}`}
          </p>
        </div>
        <div className={controlStyles.buttonRow}>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            disabled={isPending}
            onClick={() => void checkConnection()}
          >
            Kiểm tra
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onEdit}>
            Sửa
          </button>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            onClick={() => setIsConfirmingDelete(true)}
          >
            Xoá…
          </button>
        </div>
      </div>
      <StatusNotice outcome={outcome} />
      {isConfirmingDelete && (
        <div role="group" aria-label={`Xác nhận xoá ${connection.name}`} className={styles.card}>
          <span>Xoá kết nối {connection.name}? Các luồng trên n8n vẫn còn nguyên.</span>
          <div className={controlStyles.buttonRow}>
            <button
              type="button"
              className={controlStyles.dangerButton}
              disabled={isPending}
              onClick={() => void removeConnection()}
            >
              Xoá kết nối
            </button>
            <button
              type="button"
              className={controlStyles.secondaryButton}
              onClick={() => setIsConfirmingDelete(false)}
            >
              Giữ lại
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

function ConnectionForm({
  connection,
  onClose,
}: {
  connection: N8nConnection | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(connection?.name ?? 'n8n trên máy');
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? 'http://localhost:5678');
  const [apiKey, setApiKey] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const { outcome, isPending, performAction } = useActionOutcome();

  const saveConnection = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = saveN8nConnectionRequestSchema.safeParse({
      name,
      baseUrl,
      ...(apiKey.trim() === '' ? {} : { apiKey }),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues.at(-1)?.message ?? 'Kiểm tra lại các ô đã nhập.');
      return;
    }
    setFormError(null);
    const saved = await performAction(
      () => saveN8nConnection(connection?.id ?? null, parsed.data),
      () => null,
    );
    if (saved !== undefined) onClose();
  };

  return (
    <InlinePanel title={connection === null ? 'Thêm n8n' : `Sửa ${connection.name}`} emphasised>
      <form className={styles.stack} onSubmit={(event) => void saveConnection(event)} noValidate>
        <label className={controlStyles.field}>
          Tên
          <input
            type="text"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Địa chỉ n8n
          <input
            type="url"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="http://localhost:5678 hoặc https://ten.app.n8n.cloud"
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          API key
          <input
            type="password"
            value={apiKey}
            autoComplete="off"
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={connection === null ? '' : 'Để trống để giữ key hiện tại'}
            className={controlStyles.fieldInput}
          />
        </label>
        <p className={styles.muted}>
          Trong n8n: Settings → n8n API → Create an API key. Quyền cần có:{' '}
          <span className={styles.keyScopes}>{KEY_SCOPES}</span>. n8n cloud bản dùng thử không có
          API. Key được mã hoá trên máy này.
        </p>
        {formError !== null && (
          <span role="alert" className={controlStyles.fieldError}>
            {formError}
          </span>
        )}
        <StatusNotice outcome={outcome} />
        <div className={controlStyles.buttonRow}>
          <button type="submit" className={controlStyles.primaryButton} disabled={isPending}>
            Lưu
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Đóng
          </button>
        </div>
      </form>
    </InlinePanel>
  );
}
