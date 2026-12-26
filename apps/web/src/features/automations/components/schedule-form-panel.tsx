'use client';

import { type FormEvent, useState } from 'react';
import {
  DELIVERY_LIMIT,
  type DeliveryAction,
  type Department,
  saveScheduleRequestSchema,
  type Schedule,
  SCHEDULE_EVERY_HOURS_LIMITS,
  type ScheduleTiming,
  TASK_PRIORITIES,
  type TaskReviewPolicy,
} from '@aiteam/contracts';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { PRIORITY_PRESENTATION } from '../../tasks/task-labels';
import { saveSchedule } from '../automations-api';
import { WEEKDAY_OPTIONS } from '../schedule-labels';
import styles from './automations.module.css';
import {
  createTaskTemplate,
  TaskAssignmentFields,
  type TaskTemplate,
  useTaskTemplateChoices,
  WorkingDirectoryField,
} from './task-template-fields';

const TIMING_KINDS: ReadonlyArray<{ kind: ScheduleTiming['kind']; label: string }> = [
  { kind: 'daily', label: 'Hằng ngày' },
  { kind: 'weekly', label: 'Các ngày trong tuần' },
  { kind: 'every_hours', label: 'Mỗi N giờ' },
];

interface ScheduleFormPanelProps {
  departments: readonly Department[];
  actions: readonly DeliveryAction[];
  /** null: create a schedule. */
  editedSchedule: Schedule | null;
  onClose: () => void;
}

export function ScheduleFormPanel({
  departments,
  actions,
  editedSchedule,
  onClose,
}: ScheduleFormPanelProps) {
  const [template, setTemplate] = useState<TaskTemplate>(
    editedSchedule?.task ?? createTaskTemplate(departments),
  );
  const savedTiming = editedSchedule?.timing;
  const [timingKind, setTimingKind] = useState<ScheduleTiming['kind']>(
    savedTiming?.kind ?? 'daily',
  );
  const [time, setTime] = useState(
    savedTiming === undefined
      ? '08:00'
      : savedTiming.kind === 'every_hours'
        ? savedTiming.startTime
        : savedTiming.time,
  );
  const [everyHours, setEveryHours] = useState(
    savedTiming?.kind === 'every_hours' ? savedTiming.everyHours : 4,
  );
  const [weekdays, setWeekdays] = useState<number[]>(
    savedTiming?.kind === 'weekly' ? savedTiming.weekdays : [1, 2, 3, 4, 5],
  );
  const [reviewPolicy, setReviewPolicy] = useState<TaskReviewPolicy>(
    editedSchedule?.reviewPolicy ?? 'final_review',
  );
  const [outputStepId, setOutputStepId] = useState(editedSchedule?.outputStepId ?? '');
  const [actionId, setActionId] = useState(editedSchedule?.delivery?.actionId ?? '');
  const [deliveryLimit, setDeliveryLimit] = useState<number>(
    editedSchedule?.delivery?.limit ?? DELIVERY_LIMIT.default,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const { outcome, isPending, performAction } = useActionOutcome();

  const choices = useTaskTemplateChoices(template);
  const { workflows, chosenWorkflow, resultSteps, handsOff, waitsForUser } = choices;

  const changeTemplate = (changes: Partial<TaskTemplate>) => {
    setTemplate((previous) => ({ ...previous, ...changes }));
    setFormError(null);
  };

  const buildTiming = (): ScheduleTiming => {
    switch (timingKind) {
      case 'daily':
        return { kind: 'daily', time };
      case 'weekly':
        return { kind: 'weekly', weekdays, time };
      case 'every_hours':
        return { kind: 'every_hours', everyHours, startTime: time };
    }
  };

  const submitSchedule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = saveScheduleRequestSchema.safeParse({
      timing: buildTiming(),
      reviewPolicy,
      // A step of another workflow (the choice changed) falls back to the automatic one.
      outputStepId: resultSteps.some((step) => step.id === outputStepId) ? outputStepId : null,
      delivery: actionId === '' ? null : { actionId, limit: deliveryLimit },
      task: template,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Dữ liệu chưa hợp lệ.');
      return;
    }
    setFormError(null);
    const saved = await performAction(
      () => saveSchedule(editedSchedule?.id ?? null, parsed.data),
      () => null,
    );
    if (saved !== undefined) onClose();
  };

  return (
    <InlinePanel
      title={editedSchedule === null ? 'Tạo lịch mới' : `Sửa lịch ${editedSchedule.task.title}`}
      emphasised
    >
      <form onSubmit={(event) => void submitSchedule(event)} className={styles.formStack}>
        <fieldset className={styles.choices}>
          <legend>Chạy khi nào</legend>
          {TIMING_KINDS.map(({ kind, label }) => (
            <button
              key={kind}
              type="button"
              className={controlStyles.pillButton}
              aria-pressed={timingKind === kind}
              onClick={() => setTimingKind(kind)}
            >
              {label}
            </button>
          ))}
        </fieldset>
        {timingKind === 'weekly' && (
          <fieldset className={styles.choices}>
            <legend>Ngày trong tuần</legend>
            {WEEKDAY_OPTIONS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={controlStyles.pillButton}
                aria-pressed={weekdays.includes(value)}
                onClick={() =>
                  setWeekdays((previous) =>
                    previous.includes(value)
                      ? previous.filter((day) => day !== value)
                      : [...previous, value],
                  )
                }
              >
                {label}
              </button>
            ))}
          </fieldset>
        )}
        <div className={styles.formGrid}>
          {timingKind === 'every_hours' && (
            <label className={controlStyles.field}>
              Số giờ giữa hai lần
              <input
                type="number"
                min={SCHEDULE_EVERY_HOURS_LIMITS.min}
                max={SCHEDULE_EVERY_HOURS_LIMITS.max}
                value={everyHours}
                onChange={(event) => setEveryHours(Number(event.target.value))}
                className={controlStyles.fieldInput}
              />
            </label>
          )}
          <label className={controlStyles.field}>
            {timingKind === 'every_hours' ? 'Bắt đầu từ' : 'Giờ chạy'} (giờ của máy)
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className={controlStyles.fieldInput}
            />
          </label>
        </div>

        <fieldset className={styles.choices}>
          <legend>Khi agent làm xong</legend>
          <button
            type="button"
            className={controlStyles.pillButton}
            aria-pressed={reviewPolicy === 'final_review'}
            onClick={() => setReviewPolicy('final_review')}
          >
            Chờ tôi duyệt
          </button>
          <button
            type="button"
            className={controlStyles.pillButton}
            aria-pressed={reviewPolicy === 'unattended'}
            onClick={() => setReviewPolicy('unattended')}
          >
            Tự động hoàn toàn
          </button>
        </fieldset>
        <p className={styles.mutedText}>
          {reviewPolicy === 'final_review'
            ? 'Bạn duyệt kết quả thì task mới hoàn thành. Từ chối thì agent làm lại theo ghi chú của bạn.'
            : 'Không ai được hỏi. Agent xin làm việc nhạy cảm (deploy, xoá dữ liệu, gửi ra ngoài) thì bị từ chối.'}
        </p>
        {reviewPolicy === 'unattended' && waitsForUser && (
          <p role="alert" className={styles.problem}>
            Quy trình “{chosenWorkflow?.name}” có bước chờ bạn duyệt, nên lịch vẫn dừng ở bước đó.
          </p>
        )}

        {reviewPolicy === 'unattended' && handsOff && (
          <p className={styles.problem}>
            Quy trình “{chosenWorkflow?.name}” có bước giao phòng khác. Nếu quy trình của phòng đó
            có bước chờ bạn duyệt thì lịch dừng ở bước đó.
          </p>
        )}

        <div className={styles.formGrid}>
          <label className={controlStyles.field}>
            Gửi kết quả
            <select
              value={actionId}
              onChange={(event) => setActionId(event.target.value)}
              className={controlStyles.fieldInput}
            >
              <option value="">Không gửi gì</option>
              {actions.map((action) => (
                <option key={action.id} value={action.id}>
                  {action.name}
                </option>
              ))}
            </select>
          </label>
          {actionId !== '' && (
            <label className={controlStyles.field}>
              Gửi tối đa mỗi lần chạy
              <input
                type="number"
                min={DELIVERY_LIMIT.min}
                max={DELIVERY_LIMIT.max}
                value={deliveryLimit}
                onChange={(event) => setDeliveryLimit(Number(event.target.value))}
                className={controlStyles.fieldInput}
              />
            </label>
          )}
        </div>
        <p className={styles.mutedText}>
          {actionId === ''
            ? 'Để tự đăng bài hay gửi mail, tạo hành động ở tab Hành động rồi chọn ở đây.'
            : 'Task xong thì nền tảng tự gửi, mục trùng bị bỏ qua. Nên bấm Chạy thử trước để xem nội dung.'}
        </p>

        <label className={controlStyles.field}>
          Tiêu đề task
          <input
            type="text"
            value={template.title}
            onChange={(event) => changeTemplate({ title: event.target.value })}
            placeholder="Quét lỗi và sửa test hỏng"
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Mô tả
          <textarea
            value={template.description}
            onChange={(event) => changeTemplate({ description: event.target.value })}
            rows={4}
            placeholder="Mỗi lần chạy agent cần làm gì"
            className={`${controlStyles.fieldInput} ${styles.textArea}`}
          />
        </label>
        <label className={controlStyles.field}>
          Tiêu chí hoàn thành, mỗi dòng một tiêu chí
          <textarea
            value={template.criteria}
            onChange={(event) => changeTemplate({ criteria: event.target.value })}
            rows={2}
            className={`${controlStyles.fieldInput} ${styles.textArea}`}
          />
        </label>
        <WorkingDirectoryField
          value={template.workingDirectory}
          onChange={(workingDirectory) => changeTemplate({ workingDirectory })}
        />
        <p className={styles.mutedText}>
          Mỗi lần chạy bắt đầu từ commit hiện tại (HEAD) của thư mục. Agent không thấy file chưa
          commit, và không thấy kết quả lần trước nếu bạn chưa merge.
        </p>

        <div className={styles.formGrid}>
          <TaskAssignmentFields
            departments={departments}
            template={template}
            choices={choices}
            onChange={changeTemplate}
            outputStepId={outputStepId}
            onOutputStepChange={
              reviewPolicy === 'final_review' || actionId !== '' ? setOutputStepId : null
            }
          />
          <label className={controlStyles.field}>
            Ưu tiên
            <select
              value={template.priority}
              onChange={(event) => {
                const chosen = TASK_PRIORITIES.find(
                  (candidate) => String(candidate) === event.target.value,
                );
                if (chosen !== undefined) changeTemplate({ priority: chosen });
              }}
              className={controlStyles.fieldInput}
            >
              {TASK_PRIORITIES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {PRIORITY_PRESENTATION[candidate].label}
                </option>
              ))}
            </select>
          </label>
          <label className={controlStyles.field}>
            Lệnh kiểm thử
            <input
              type="text"
              value={template.testCommand}
              onChange={(event) => changeTemplate({ testCommand: event.target.value })}
              placeholder="npm test"
              className={controlStyles.fieldInput}
            />
          </label>
          <label className={controlStyles.field}>
            Lệnh chạy giao diện (có {'{port}'})
            <input
              type="text"
              value={template.previewCommand}
              onChange={(event) => changeTemplate({ previewCommand: event.target.value })}
              placeholder="npm run dev -- --port {port} --host 127.0.0.1"
              className={controlStyles.fieldInput}
            />
          </label>
        </div>

        {formError !== null && (
          <span role="alert" className={controlStyles.fieldError}>
            {formError}
          </span>
        )}
        {workflows.status === 'error' && (
          <StatusNotice outcome={{ tone: 'error', error: workflows.error }} />
        )}
        <StatusNotice outcome={outcome} />
        <div className={controlStyles.buttonRow}>
          <button
            type="submit"
            className={controlStyles.primaryButton}
            disabled={isPending || workflows.status !== 'success'}
          >
            Lưu lịch
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Huỷ
          </button>
        </div>
      </form>
    </InlinePanel>
  );
}
