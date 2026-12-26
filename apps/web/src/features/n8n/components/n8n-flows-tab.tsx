'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { N8nConnection, N8nFlow } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { controlStyles, StatusNotice, ToggleSwitch } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { allowFlowHandover, loadN8nConnections, loadN8nFlows, toggleN8nFlow } from '../n8n-api';
import { describeRunStatus, describeSteps } from '../n8n-labels';
import { N8nFlowAiPanel } from './n8n-flow-ai-panel';
import { FlowRequests, OpenRequests } from './n8n-step-requests';
import styles from './n8n.module.css';

/** "Luồng n8n" of /automations: n8n is only called while this tab is open. */
export function N8nFlowsTab({ openedConnectionId }: { openedConnectionId: string | null }) {
  const connections = useApiQuery('n8n-connections', loadN8nConnections);
  const [chosenId, setChosenId] = useState(openedConnectionId);

  if (connections.status === 'loading') return <p className={styles.muted}>Đang tải kết nối…</p>;
  if (connections.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: connections.error }} />;
  }
  const connection = connections.result.find(({ id }) => id === chosenId) ?? connections.result[0];
  if (connection === undefined) {
    return (
      <section className={controlStyles.panel} aria-label="Chưa có kết nối n8n">
        <h2 className={controlStyles.panelTitle}>Chưa có kết nối n8n</h2>
        <p className={styles.muted}>
          Thêm n8n trên máy hoặc n8n cloud ở <Link href="/settings/">Cài đặt</Link> để xem, bật tắt
          luồng và nhờ AI dựng luồng mới.
        </p>
      </section>
    );
  }
  return (
    <div className={styles.stack}>
      {connections.result.length > 1 && (
        <label className={controlStyles.field}>
          Máy chủ n8n
          <select
            value={connection.id}
            onChange={(event) => setChosenId(event.target.value)}
            className={controlStyles.fieldInput}
          >
            {connections.result.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ConnectionFlows key={connection.id} connection={connection} />
    </div>
  );
}

function ConnectionFlows({ connection }: { connection: N8nConnection }) {
  const flows = useApiQuery(`n8n-flows:${connection.id}`, () => loadN8nFlows(connection.id));
  const [isAiOpen, setIsAiOpen] = useState(false);

  return (
    <>
      <div className={styles.header}>
        <p className={styles.muted}>
          Luồng chạy trên n8n, kể cả khi aiteam tắt, miễn là n8n đang bật.
        </p>
        <div className={controlStyles.buttonRow}>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            aria-label="Đọc lại danh sách luồng"
            title="Đọc lại danh sách luồng"
            onClick={flows.reload}
          >
            ↻
          </button>
          <a
            className={controlStyles.secondaryButton}
            href={`${connection.baseUrl}/workflow/new`}
            target="_blank"
            rel="noreferrer noopener"
          >
            Tự tạo trong n8n
          </a>
          <button
            type="button"
            className={controlStyles.primaryButton}
            aria-expanded={isAiOpen}
            onClick={() => setIsAiOpen(true)}
          >
            AI gợi ý luồng
          </button>
        </div>
      </div>
      {isAiOpen && <N8nFlowAiPanel connection={connection} onClose={() => setIsAiOpen(false)} />}
      <OpenRequests connectionId={connection.id} />
      {flows.status === 'loading' && <p className={styles.muted}>Đang đọc luồng từ n8n…</p>}
      {flows.status === 'error' && <StatusNotice outcome={{ tone: 'error', error: flows.error }} />}
      {flows.status === 'success' && (
        <>
          {flows.result.runsProblem !== null && (
            <p className={styles.warning}>
              Không đọc được lần chạy gần nhất: {flows.result.runsProblem}
            </p>
          )}
          {flows.result.flows.length === 0 && (
            <p className={styles.muted}>n8n chưa có luồng nào.</p>
          )}
          {flows.result.flows.map((flow) => (
            <FlowCard key={flow.id} connectionId={connection.id} flow={flow} />
          ))}
          {flows.result.truncated && (
            <p className={styles.muted}>Còn nhiều luồng khác, mở n8n để xem hết.</p>
          )}
        </>
      )}
    </>
  );
}

function FlowCard({ connectionId, flow }: { connectionId: string; flow: N8nFlow }) {
  const { outcome, isPending, performAction } = useActionOutcome();
  const { lastRun } = flow;
  const [showsRequests, setShowsRequests] = useState(false);
  /** Until the list is read again the card shows the old state: no second click meanwhile. */
  const [changedFlow, setChangedFlow] = useState<N8nFlow | null>(null);
  const isLocked = isPending || changedFlow === flow;
  const changeFlow = async <Result extends object>(
    startChange: () => Promise<Result>,
    describeSuccess: (result: Result) => string | null,
  ) => {
    setChangedFlow(flow);
    const changed = await performAction(startChange, describeSuccess);
    if (changed === undefined) setChangedFlow(null);
  };
  return (
    <article className={`${controlStyles.panel} ${styles.card}`} aria-label={flow.name}>
      <div className={styles.header}>
        <strong>{flow.name}</strong>
        <div className={controlStyles.buttonRow}>
          <ToggleSwitch
            pressed={flow.active}
            accessibleLabel={`${flow.active ? 'Tắt' : 'Bật'} luồng ${flow.name}`}
            visibleLabel={flow.active ? 'Đang bật' : 'Đang tắt'}
            disabled={isLocked}
            onToggle={() =>
              void changeFlow(
                async () => {
                  await toggleN8nFlow(connectionId, flow.id, !flow.active);
                  return {};
                },
                () => null,
              )
            }
          />
          <ToggleSwitch
            pressed={flow.handover}
            accessibleLabel={`${flow.handover ? 'Không cho' : 'Cho phép'} luồng ${flow.name} giao việc`}
            visibleLabel={flow.handover ? 'Được giao việc' : 'Không giao việc'}
            disabled={isLocked}
            onToggle={() =>
              void changeFlow(
                () => allowFlowHandover(connectionId, flow.id, !flow.handover),
                ({ waitingRunCount }) =>
                  waitingRunCount === 0
                    ? null
                    : `Có ${waitingRunCount} lần chạy đang chờ sẵn, aiteam sẽ nhận nếu là việc giao.`,
              )
            }
          />
          <a
            className={controlStyles.secondaryButton}
            href={flow.editorUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            Mở n8n
          </a>
        </div>
      </div>
      <p className={styles.muted}>{describeSteps(flow.stepNames)}</p>
      <p className={styles.muted}>
        {lastRun === null
          ? 'Chưa thấy lần chạy gần đây'
          : `Lần gần nhất: ${describeRunStatus(lastRun.status)}${
              lastRun.startedAt === null
                ? ''
                : `, ${new Date(lastRun.startedAt).toLocaleString('vi-VN')}`
            }`}
      </p>
      <div className={styles.reason}>
        <StatusNotice outcome={outcome} />
      </div>
      <div className={controlStyles.buttonRow}>
        <button
          type="button"
          className={controlStyles.secondaryButton}
          aria-expanded={showsRequests}
          onClick={() => setShowsRequests(!showsRequests)}
        >
          {showsRequests ? 'Ẩn việc đã giao' : 'Việc đã giao'}
        </button>
      </div>
      {showsRequests && <FlowRequests connectionId={connectionId} flowId={flow.id} />}
    </article>
  );
}
