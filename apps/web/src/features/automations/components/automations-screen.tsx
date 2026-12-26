'use client';

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Schedule } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { StrokeIcon } from '../../../shared/ui/stroke-icon';
import { loadDepartments } from '../../organization/organization-api';
import { loadDeliveryActions, loadSchedules } from '../automations-api';
import styles from './automations.module.css';
import { ScheduleCard } from './schedule-card';

/** Loaded when opened: most visits only look at the schedules. */
const ScheduleFormPanel = dynamic(() =>
  import('./schedule-form-panel').then((loaded) => loaded.ScheduleFormPanel),
);
const DeliveryActionsTab = dynamic(() =>
  import('./delivery-actions-tab').then((loaded) => loaded.DeliveryActionsTab),
);
const N8nStepsTab = dynamic(() =>
  import('../../n8n/components/n8n-steps-tab').then((loaded) => loaded.N8nStepsTab),
);
const N8nFlowsTab = dynamic(() =>
  import('../../n8n/components/n8n-flows-tab').then((tabModule) => tabModule.N8nFlowsTab),
);

type Tab = 'schedules' | 'actions' | 'n8n' | 'n8n-steps';
const TABS: ReadonlyArray<{ tab: Tab; label: string }> = [
  { tab: 'schedules', label: 'Lịch' },
  { tab: 'actions', label: 'Hành động gửi' },
  { tab: 'n8n', label: 'Luồng n8n' },
  { tab: 'n8n-steps', label: 'Bước việc' },
];
const PLUS_ICON = 'M12 5v14M5 12h14';

/** /automations : schedules that create tasks by themselves, with their latest runs. */
export function AutomationsScreen() {
  const departments = useApiQuery('departments', loadDepartments);
  const schedules = useApiQuery('schedules', loadSchedules);
  const actions = useApiQuery('delivery-actions', loadDeliveryActions);
  const searchParams = useSearchParams();
  const openedTaskId = searchParams.get('task');
  /** Set by the bell: the n8n server whose work waits for the user. */
  const linkedN8nId = searchParams.get('n8n');
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('schedules');
  const [openedN8n, setOpenedN8n] = useState({ connectionId: linkedN8nId, visit: 0 });
  useEffect(() => {
    if (linkedN8nId === null) return;
    setTab('n8n');
    setOpenedN8n(({ visit }) => ({ connectionId: linkedN8nId, visit: visit + 1 }));
    // Out of the address again, so the same link works a second time.
    router.replace('/automations/', { scroll: false });
  }, [linkedN8nId, router]);
  /** undefined: form closed; null: new schedule. */
  const [editedSchedule, setEditedSchedule] = useState<Schedule | null | undefined>(undefined);
  useEventStream('/api/stream/workspace', (updates) => {
    if (updates.some(({ type }) => type === 'schedule.changed' || type === 'task.changed')) {
      schedules.reload();
      actions.reload();
    }
  });

  if (
    departments.status === 'loading' ||
    schedules.status === 'loading' ||
    actions.status === 'loading'
  ) {
    return <p className={styles.mutedText}>Đang tải lịch…</p>;
  }
  if (departments.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: departments.error }} />;
  }
  if (schedules.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: schedules.error }} />;
  }
  if (actions.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: actions.error }} />;
  }
  const departmentList = departments.result;
  const tabs = (
    <div className={controlStyles.buttonRow} role="group" aria-label="Phần tự động hoá">
      {TABS.map(({ tab: candidate, label }) => (
        <button
          key={candidate}
          type="button"
          className={controlStyles.pillButton}
          aria-pressed={tab === candidate}
          onClick={() => setTab(candidate)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  if (tab === 'n8n') {
    return (
      <div className={styles.screen}>
        {tabs}
        <N8nFlowsTab key={openedN8n.visit} openedConnectionId={openedN8n.connectionId} />
      </div>
    );
  }

  if (tab === 'n8n-steps') {
    return (
      <div className={styles.screen}>
        {tabs}
        <N8nStepsTab departments={departmentList} />
      </div>
    );
  }

  if (tab === 'actions') {
    return (
      <div className={styles.screen}>
        {tabs}
        <DeliveryActionsTab actions={actions.result} />
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      {tabs}
      <div className={styles.toolbar}>
        <p className={styles.mutedText}>
          Lịch chỉ chạy khi aiteam đang mở. Lỡ giờ thì mở lại sẽ chạy bù một lần.
        </p>
        <button
          type="button"
          className={controlStyles.primaryButton}
          disabled={departmentList.length === 0}
          onClick={() => setEditedSchedule(null)}
        >
          <StrokeIcon path={PLUS_ICON} size={16} strokeWidth={2.2} /> Tạo lịch
        </button>
      </div>

      {editedSchedule !== undefined && (
        <ScheduleFormPanel
          key={editedSchedule?.id ?? 'new'}
          departments={departmentList}
          actions={actions.result}
          editedSchedule={editedSchedule}
          onClose={() => setEditedSchedule(undefined)}
        />
      )}

      {schedules.result.length === 0 && editedSchedule === undefined && (
        <section className={controlStyles.panel} aria-label="Chưa có lịch">
          <h2 className={controlStyles.panelTitle}>Chưa có lịch</h2>
          <p className={styles.mutedText}>
            {departmentList.length === 0
              ? 'Tạo phòng ban và thêm thành viên ở màn Sơ đồ tổ chức trước.'
              : 'Tạo lịch để đến giờ agent tự nhận task, ví dụ quét lỗi mỗi sáng.'}
          </p>
        </section>
      )}

      <div className={styles.list}>
        {schedules.result.map((schedule) => (
          <ScheduleCard
            key={schedule.id}
            schedule={schedule}
            departmentName={
              departmentList.find(({ id }) => id === schedule.task.departmentId)?.name ?? ''
            }
            actionName={
              actions.result.find(({ id }) => id === schedule.delivery?.actionId)?.name ?? null
            }
            openedTaskId={openedTaskId}
            onEdit={() => setEditedSchedule(schedule)}
            onDeleted={() => {
              if (editedSchedule?.id === schedule.id) setEditedSchedule(undefined);
            }}
          />
        ))}
      </div>
    </div>
  );
}
