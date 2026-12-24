'use client';

import { useState } from 'react';
import type { Schedule } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { useEventStream } from '../../../shared/api/use-event-stream';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { StrokeIcon } from '../../../shared/ui/stroke-icon';
import { loadDepartments } from '../../organization/organization-api';
import { loadSchedules } from '../automations-api';
import styles from './automations.module.css';
import { ScheduleCard } from './schedule-card';
import { ScheduleFormPanel } from './schedule-form-panel';

const PLUS_ICON = 'M12 5v14M5 12h14';

/** /automations : schedules that create tasks by themselves, with their latest runs. */
export function AutomationsScreen() {
  const departments = useApiQuery('departments', loadDepartments);
  const schedules = useApiQuery('schedules', loadSchedules);
  /** undefined: form closed; null: new schedule. */
  const [editedSchedule, setEditedSchedule] = useState<Schedule | null | undefined>(undefined);
  useEventStream('/api/stream/workspace', (updates) => {
    if (updates.some(({ type }) => type === 'schedule.changed' || type === 'task.changed')) {
      schedules.reload();
    }
  });

  if (departments.status === 'loading' || schedules.status === 'loading') {
    return <p className={styles.mutedText}>Đang tải lịch…</p>;
  }
  if (departments.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: departments.error }} />;
  }
  if (schedules.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: schedules.error }} />;
  }
  const departmentList = departments.result;

  return (
    <div className={styles.screen}>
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
