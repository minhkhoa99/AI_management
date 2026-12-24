'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DELIVERY_STATUSES, type Schedule, type ScheduleRun } from '@aiteam/contracts';
import { controlStyles, StatusNotice, ToggleSwitch } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { SUBTASK_STATUS_LABELS } from '../../tasks/task-labels';
import {
  deleteSchedule,
  runScheduleNow,
  runScheduleTrial,
  toggleSchedule,
} from '../automations-api';
import {
  DELIVERY_STATUS_LABELS,
  describeNextRun,
  describeTiming,
  formatMoment,
  RUN_TRIGGER_LABELS,
} from '../schedule-labels';
import styles from './automations.module.css';
import { DeliveryList } from './delivery-list';

interface ScheduleCardProps {
  schedule: Schedule;
  departmentName: string;
  /** null: the schedule sends nothing. */
  actionName: string | null;
  /** Task whose run is shown opened (link from an approval). */
  openedTaskId: string | null;
  onEdit: () => void;
  onDeleted: () => void;
}

export function ScheduleCard({
  schedule,
  departmentName,
  actionName,
  openedTaskId,
  onEdit,
  onDeleted,
}: ScheduleCardProps) {
  const [confirmsDeletion, setConfirmsDeletion] = useState(false);
  const { outcome, isPending, performAction } = useActionOutcome();
  const title = schedule.task.title;

  return (
    <section className={controlStyles.panel} aria-label={`Lịch ${title}`}>
      <div className={styles.cardHeader}>
        <h2 className={controlStyles.panelTitle}>{title}</h2>
        <ToggleSwitch
          pressed={schedule.enabled}
          accessibleLabel={`${schedule.enabled ? 'Tắt' : 'Bật'} lịch ${title}`}
          visibleLabel={schedule.enabled ? 'Đang bật' : 'Đã tắt'}
          disabled={isPending}
          onToggle={() =>
            void performAction(
              () => toggleSchedule(schedule.id, !schedule.enabled),
              () => null,
            )
          }
        />
      </div>
      <p className={styles.mutedText}>
        {describeTiming(schedule.timing)} · Phòng {departmentName} ·{' '}
        {schedule.reviewPolicy === 'final_review' ? 'Chờ bạn duyệt' : 'Tự động hoàn toàn'}
        {actionName === null ? '' : ` · Gửi: ${actionName}`}
      </p>
      <p className={styles.mutedText}>{describeNextRun(schedule)}</p>
      {schedule.problem !== null && (
        <p role="alert" className={styles.problem}>
          Chưa chạy được: {schedule.problem} Tự thử lại mỗi phút.
        </p>
      )}

      {schedule.runs.length > 0 && (
        <ul className={styles.runList} aria-label={`Các lần chạy của ${title}`}>
          {schedule.runs.map((scheduleRun) => (
            <RunRow
              key={scheduleRun.id}
              scheduleRun={scheduleRun}
              startsOpened={scheduleRun.task?.id === openedTaskId}
            />
          ))}
        </ul>
      )}

      <StatusNotice outcome={outcome} />
      {confirmsDeletion ? (
        <div className={controlStyles.buttonRow}>
          <span className={styles.mutedText}>Xoá lịch này? Các task đã tạo vẫn được giữ.</span>
          <button
            type="button"
            className={controlStyles.dangerButton}
            disabled={isPending}
            onClick={() =>
              void performAction(
                () => deleteSchedule(schedule.id).then(onDeleted),
                () => null,
              )
            }
          >
            Xoá lịch
          </button>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            onClick={() => setConfirmsDeletion(false)}
          >
            Huỷ
          </button>
        </div>
      ) : (
        <div className={controlStyles.buttonRow}>
          <button
            type="button"
            className={controlStyles.primaryButton}
            disabled={isPending || schedule.hasUnfinishedRun}
            title={schedule.hasUnfinishedRun ? 'Lần chạy trước chưa xong' : undefined}
            onClick={() =>
              void performAction(
                () => runScheduleNow(schedule.id),
                () => 'Đã tạo task.',
              )
            }
          >
            Chạy ngay
          </button>
          {schedule.delivery !== null && (
            <button
              type="button"
              className={controlStyles.secondaryButton}
              disabled={isPending}
              title="Agent làm thật, nội dung chỉ để xem, không gửi"
              onClick={() =>
                void performAction(
                  () => runScheduleTrial(schedule.id),
                  () => 'Đang chạy thử. Xong thì bấm "Xem nội dung", không có gì được gửi.',
                )
              }
            >
              Chạy thử
            </button>
          )}
          <button type="button" className={controlStyles.secondaryButton} onClick={onEdit}>
            Sửa
          </button>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            onClick={() => setConfirmsDeletion(true)}
          >
            Xoá
          </button>
        </div>
      )}
    </section>
  );
}

function RunRow({
  scheduleRun,
  startsOpened,
}: {
  scheduleRun: ScheduleRun;
  startsOpened: boolean;
}) {
  const [isOpened, setIsOpened] = useState(startsOpened);
  const { task, deliveryCounts } = scheduleRun;
  const countTexts = DELIVERY_STATUSES.flatMap((status) => {
    const count = deliveryCounts[status];
    return count === undefined ? [] : [`${count} ${DELIVERY_STATUS_LABELS[status]}`];
  });
  return (
    <li className={styles.runRow}>
      <span className={styles.runMoment}>{formatMoment(scheduleRun.createdAt)}</span>
      <span>{scheduleRun.isTrial ? 'Chạy thử' : RUN_TRIGGER_LABELS[scheduleRun.trigger]}</span>
      {task === null ? (
        <span className={styles.mutedText}>task đã xoá</span>
      ) : (
        <>
          <span>
            {task.code} {SUBTASK_STATUS_LABELS[task.status]}
          </span>
          <Link href={buildMonitorHref(task)}>Xem agent</Link>
          <Link href={`/tasks/?task=${encodeURIComponent(task.id)}`}>Chi tiết task</Link>
        </>
      )}
      {countTexts.length > 0 && (
        <>
          <span className={deliveryCounts.unknown === undefined ? undefined : styles.problem}>
            {countTexts.join(' · ')}
          </span>
          <button
            type="button"
            className={controlStyles.pillButton}
            aria-expanded={isOpened}
            onClick={() => setIsOpened(!isOpened)}
          >
            {isOpened ? 'Ẩn nội dung' : 'Xem nội dung'}
          </button>
          {isOpened && <DeliveryList source={{ kind: 'run', id: scheduleRun.id }} />}
        </>
      )}
    </li>
  );
}

function buildMonitorHref(task: NonNullable<ScheduleRun['task']>): string {
  const query = new URLSearchParams({ task: task.id });
  if (task.assigneeAgentId !== null) query.set('agent', task.assigneeAgentId);
  return `/monitor/?${query.toString()}`;
}
