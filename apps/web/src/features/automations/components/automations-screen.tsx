'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { Schedule } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { StrokeIcon } from '../../../shared/ui/stroke-icon';
import { loadDepartments } from '../../organization/organization-api';
import { loadDeliveryActions, loadSchedules } from '../automations-api';
import styles from './automations.module.css';
import { DeliveryActionsTab } from './delivery-actions-tab';
import { ScheduleCard } from './schedule-card';
import { ScheduleFormPanel } from './schedule-form-panel';

/** Loaded when opened: most visits only look at the schedules. */
const N8nFlowsTab = dynamic(() =>
  import('../../n8n/components/n8n-flows-tab').then((tabModule) => tabModule.N8nFlowsTab),
);

const PLUS_ICON = 'M12 5v14M5 12h14';

/** /automations : schedules that create tasks by themselves, with their latest runs. */
export function AutomationsScreen() {
  const departments = useApiQuery('departments', loadDepartments);
  const schedules = useApiQuery('schedules', loadSchedules);
  const actions = useApiQuery('delivery-actions', loadDeliveryActions);
  const openedTaskId = useSearchParams().get('task');
  const [tab, setTab] = useState<'schedules' | 'actions' | 'n8n'>('schedules');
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
      <button
        type="button"
        className={controlStyles.pillButton}
        aria-pressed={tab === 'schedules'}
        onClick={() => setTab('schedules')}
      >
        Lịch
      </button>
      <button
        type="button"
        className={controlStyles.pillButton}
        aria-pressed={tab === 'actions'}
        onClick={() => setTab('actions')}
      >
        Hành động gửi
      </button>
      <button
        type="button"
        className={controlStyles.pillButton}
        aria-pressed={tab === 'n8n'}
        onClick={() => setTab('n8n')}
      >
        Luồng n8n
      </button>
    </div>
  );

  if (tab === 'n8n') {
    return (
      <div className={styles.screen}>
        {tabs}
        <N8nFlowsTab />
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
