'use client';

import { type FormEvent, useState } from 'react';
import {
  canRunWithoutTools,
  type Department,
  N8N_RESULT_FIELD_TYPES,
  N8N_STEP_LIMITS,
  type N8nResultField,
  type N8nStep,
  type N8nStepKind,
  saveN8nStepRequestSchema,
  type SuggestedN8nStep,
  type TaskReviewPolicy,
} from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import automationStyles from '../../automations/components/automations.module.css';
import {
  createTaskTemplate,
  TaskAssignmentFields,
  type TaskTemplate,
  useTaskTemplateChoices,
  WorkingDirectoryField,
} from '../../automations/components/task-template-fields';
import {
  type EngineChoice,
  EngineFields,
  toEngineRequest,
} from '../../org/components/engine-fields';
import { loadDepartments } from '../../organization/organization-api';
import { saveN8nStep } from '../n8n-api';
import styles from './n8n.module.css';

const FIELD_TYPE_LABELS: Record<N8nResultField['type'], string> = {
  text: 'Chữ',
  number: 'Số',
  boolean: 'Đúng/sai',
  list: 'Danh sách',
};
const EMPTY_FIELD: N8nResultField = { name: '', type: 'text', required: true, description: '' };

interface N8nStepFormProps {
  /** null: a new step. */
  editedStep: N8nStep | null;
  /** What the AI proposed for a new step. */
  suggestion?: SuggestedN8nStep;
  onClose: () => void;
  onSaved?: (step: N8nStep) => void;
}

export function N8nStepForm(props: N8nStepFormProps) {
  const departments = useApiQuery('departments', loadDepartments);
  if (departments.status === 'loading') return <p className={styles.muted}>Đang tải…</p>;
  if (departments.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: departments.error }} />;
  }
  return <StepFields {...props} departments={departments.result} />;
}

function StepFields({
  editedStep,
  suggestion,
  departments,
  onClose,
  onSaved,
}: N8nStepFormProps & { departments: readonly Department[] }) {
  const start = editedStep ?? suggestion;
  const runner = editedStep?.runner;
  const [name, setName] = useState(start?.name ?? '');
  const [instructions, setInstructions] = useState(start?.instructions ?? '');
  const [resultKind, setResultKind] = useState(start?.result.kind ?? 'text');
  const [fields, setFields] = useState<N8nResultField[]>(
    start?.result.kind === 'json' ? start.result.fields : [EMPTY_FIELD],
  );
  const [reviewPolicy, setReviewPolicy] = useState<TaskReviewPolicy>(
    editedStep?.reviewPolicy ?? 'final_review',
  );
  const [dailyLimit, setDailyLimit] = useState<number>(
    editedStep?.dailyLimit ?? N8N_STEP_LIMITS.dailyDefault,
  );
  const [kind, setKind] = useState<N8nStepKind>(runner?.kind ?? 'answer');
  const [engine, setEngine] = useState<EngineChoice>(
    runner?.kind === 'answer'
      ? {
          provider: runner.provider,
          connectionId: runner.connectionId ?? '',
          model: runner.model ?? '',
        }
      : { provider: 'claude_code', connectionId: '', model: '' },
  );
  const [template, setTemplate] = useState<TaskTemplate>(
    runner?.kind === 'department' ? runner.task : createTaskTemplate(departments),
  );
  const [outputStepId, setOutputStepId] = useState(
    runner?.kind === 'department' ? (runner.outputStepId ?? '') : '',
  );
  const [formError, setFormError] = useState<string | null>(null);
  const { outcome, isPending, performAction } = useActionOutcome();

  const mustBeReviewed = kind === 'answer' && !canRunWithoutTools(engine.provider);
  const usedPolicy = mustBeReviewed ? 'final_review' : reviewPolicy;

  const saveStep = async (event: FormEvent, resultStepIds: readonly string[]) => {
    event.preventDefault();
    const parsed = saveN8nStepRequestSchema.safeParse({
      name,
      instructions,
      result: resultKind === 'text' ? { kind: 'text' } : { kind: 'json', fields },
      reviewPolicy: usedPolicy,
      dailyLimit,
      runner:
        kind === 'answer'
          ? { kind, ...toEngineRequest(engine) }
          : {
              kind,
              // Replaced by the step's name and instructions with every piece of work.
              task: { ...template, title: name, description: '' },
              outputStepId: resultStepIds.includes(outputStepId) ? outputStepId : null,
            },
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Kiểm tra lại các ô đã nhập.');
      return;
    }
    setFormError(null);
    const saved = await performAction(
      () => saveN8nStep(editedStep?.id ?? null, parsed.data),
      () => null,
    );
    if (saved === undefined) return;
    onSaved?.(saved);
    onClose();
  };

  const choices = useTaskTemplateChoices(template);
  const resultStepIds = choices.resultSteps.map(({ id }) => id);
  const pill = (label: string, pressed: boolean, choose: () => void, disabled = false) => (
    <button
      type="button"
      className={controlStyles.pillButton}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={choose}
    >
      {label}
    </button>
  );

  return (
    <InlinePanel
      title={editedStep === null ? 'Tạo bước việc' : `Sửa bước việc ${editedStep.name}`}
      emphasised
    >
      <form
        className={styles.stack}
        onSubmit={(event) => void saveStep(event, resultStepIds)}
        noValidate
      >
        <label className={controlStyles.field}>
          Tên bước
          <input
            type="text"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            placeholder="Phân loại email"
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Yêu cầu
          <textarea
            value={instructions}
            rows={4}
            maxLength={N8N_STEP_LIMITS.instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="Đọc email và chọn đúng một nhóm: hỏi giá, khiếu nại, khác."
            className={`${controlStyles.fieldInput} ${styles.textArea}`}
          />
        </label>

        <fieldset className={automationStyles.choices}>
          <legend>Ai làm</legend>
          {pill('AI độc lập', kind === 'answer', () => setKind('answer'))}
          {pill(
            'Phòng ban',
            kind === 'department',
            () => setKind('department'),
            departments.length === 0,
          )}
        </fieldset>
        {kind === 'answer' ? (
          <>
            <p className={styles.muted}>
              AI đọc dữ liệu luồng đưa vào và trả lời một lượt, không làm trên file hay mạng.
            </p>
            <EngineFields choice={engine} onChange={setEngine} />
          </>
        ) : (
          <>
            <p className={styles.muted}>
              Mỗi việc là một task của phòng, làm theo quy trình của phòng.
            </p>
            <div className={automationStyles.formGrid}>
              <TaskAssignmentFields
                departments={departments}
                template={template}
                choices={choices}
                onChange={(changes) => setTemplate((previous) => ({ ...previous, ...changes }))}
                outputStepId={outputStepId}
                onOutputStepChange={setOutputStepId}
              />
            </div>
            <WorkingDirectoryField
              value={template.workingDirectory}
              onChange={(workingDirectory) =>
                setTemplate((previous) => ({ ...previous, workingDirectory }))
              }
            />
          </>
        )}

        <fieldset className={automationStyles.choices}>
          <legend>Dạng kết quả</legend>
          {pill('Văn bản', resultKind === 'text', () => setResultKind('text'))}
          {pill('Các trường', resultKind === 'json', () => setResultKind('json'))}
        </fieldset>
        {resultKind === 'text' ? (
          <p className={styles.muted}>Bước sau trong n8n đọc ở {'{{ $json.body.text }}'}.</p>
        ) : (
          <ResultFields fields={fields} onChange={setFields} />
        )}

        <fieldset className={automationStyles.choices}>
          <legend>Khi làm xong</legend>
          {pill('Chờ tôi duyệt', usedPolicy === 'final_review', () =>
            setReviewPolicy('final_review'),
          )}
          {pill(
            'Tự động hoàn toàn',
            usedPolicy === 'unattended',
            () => setReviewPolicy('unattended'),
            mustBeReviewed,
          )}
        </fieldset>
        {mustBeReviewed && (
          <p className={styles.muted}>
            Bộ não này vẫn đọc được file trên máy, nên kết quả phải chờ bạn duyệt. Muốn tự động thì
            chọn Claude Code hoặc Custom API.
          </p>
        )}
        {kind === 'department' && usedPolicy === 'unattended' && (
          <p role="alert" className={styles.warning}>
            Dữ liệu luồng đưa vào (ví dụ email người lạ) có thể lừa agent đọc file trên máy rồi gửi
            nội dung về n8n. Chỉ chọn tự động khi bạn tin nguồn dữ liệu.
          </p>
        )}
        {kind === 'department' && usedPolicy === 'unattended' && choices.waitsForUser && (
          <p className={styles.warning}>
            Quy trình “{choices.chosenWorkflow?.name}” có bước chờ bạn duyệt, nên việc vẫn dừng ở
            bước đó.
          </p>
        )}
        <label className={controlStyles.field}>
          Số việc tối đa mỗi ngày
          <input
            type="number"
            min={1}
            max={N8N_STEP_LIMITS.dailyMax}
            value={dailyLimit}
            onChange={(event) => setDailyLimit(Number(event.target.value))}
            className={controlStyles.fieldInput}
          />
        </label>

        {formError !== null && (
          <span role="alert" className={controlStyles.fieldError}>
            {formError}
          </span>
        )}
        <StatusNotice outcome={outcome} />
        <div className={controlStyles.buttonRow}>
          <button
            type="submit"
            className={controlStyles.primaryButton}
            disabled={
              isPending || (kind === 'department' && choices.workflows.status !== 'success')
            }
          >
            Lưu bước việc
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Huỷ
          </button>
        </div>
      </form>
    </InlinePanel>
  );
}

function ResultFields({
  fields,
  onChange,
}: {
  fields: readonly N8nResultField[];
  onChange: (fields: N8nResultField[]) => void;
}) {
  const changeField = (position: number, changes: Partial<N8nResultField>) =>
    onChange(fields.map((field, index) => (index === position ? { ...field, ...changes } : field)));
  return (
    <div className={styles.stack}>
      <p className={styles.muted}>
        Bước sau trong n8n đọc ở {'{{ $json.body.data.tên_trường }}'}. Tên trường không dấu, không
        khoảng trắng.
      </p>
      {fields.map((field, position) => (
        // Rows have no identity of their own, and every input is controlled.
        <div key={position} className={styles.resultField} role="group">
          <input
            type="text"
            value={field.name}
            aria-label={`Tên trường ${position + 1}`}
            placeholder="nhom"
            onChange={(event) => changeField(position, { name: event.target.value })}
            className={controlStyles.fieldInput}
          />
          <select
            value={field.type}
            aria-label={`Kiểu trường ${position + 1}`}
            onChange={(event) => {
              const type = N8N_RESULT_FIELD_TYPES.find((known) => known === event.target.value);
              if (type !== undefined) changeField(position, { type });
            }}
            className={controlStyles.fieldInput}
          >
            {N8N_RESULT_FIELD_TYPES.map((type) => (
              <option key={type} value={type}>
                {FIELD_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={field.description}
            maxLength={300}
            aria-label={`Mô tả trường ${position + 1}`}
            placeholder="Nhóm của email"
            onChange={(event) => changeField(position, { description: event.target.value })}
            className={controlStyles.fieldInput}
          />
          <label>
            <input
              type="checkbox"
              checked={field.required}
              onChange={(event) => changeField(position, { required: event.target.checked })}
            />{' '}
            Bắt buộc
          </label>
          <button
            type="button"
            className={controlStyles.secondaryButton}
            aria-label={`Bỏ trường ${position + 1}`}
            disabled={fields.length === 1}
            onClick={() => onChange(fields.filter((_, index) => index !== position))}
          >
            Bỏ
          </button>
        </div>
      ))}
      <div className={controlStyles.buttonRow}>
        <button
          type="button"
          className={controlStyles.secondaryButton}
          disabled={fields.length >= N8N_STEP_LIMITS.resultFields}
          onClick={() => onChange([...fields, EMPTY_FIELD])}
        >
          Thêm trường
        </button>
      </div>
    </div>
  );
}
