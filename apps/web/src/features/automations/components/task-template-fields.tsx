'use client';

import { type CreateTaskRequest, type Department, describeRole } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { controlStyles, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { loadAgents } from '../../organization/organization-api';
import { pickLocalDirectory } from '../../tasks/tasks-api';
import { loadWorkflows } from '../../workflows/workflows-api';
import styles from './automations.module.css';

const DEFAULT_WORKFLOW = 'default';
const NO_WORKFLOW = 'none';

/** A task made later, by a schedule or for a flow on n8n. */
export type TaskTemplate = CreateTaskRequest;

export const createTaskTemplate = (departments: readonly Department[]): TaskTemplate => ({
  departmentId: (departments.find(({ enabled }) => enabled) ?? departments[0])?.id ?? '',
  title: '',
  description: '',
  criteria: '',
  priority: 2,
  workingDirectory: '',
  testCommand: '',
  previewCommand: '',
});

export function useTaskTemplateChoices({ departmentId, workflowId }: TaskTemplate) {
  const agents = useApiQuery(`agents:${departmentId}`, () => loadAgents(departmentId));
  const workflows = useApiQuery(`workflows:${departmentId}`, () => loadWorkflows(departmentId));
  const workflowList = workflows.status === 'success' ? workflows.result : [];
  const chosenWorkflow =
    workflowId === null
      ? undefined
      : workflowList.find((workflow) =>
          workflowId === undefined ? workflow.isDefault : workflow.id === workflowId,
        );
  const followedSteps = chosenWorkflow?.enforce === true ? chosenWorkflow.steps : [];
  return {
    workflows,
    agentList: agents.status === 'success' ? agents.result : [],
    workflowList,
    chosenWorkflow,
    /** Steps whose agent may make the result. */
    resultSteps: followedSteps.filter(
      (step) => !['user', 'department', 'qc'].includes(step.ownerRole) && step.gate !== 'qc_pass',
    ),
    handsOff: followedSteps.some((step) => step.ownerRole === 'department'),
    waitsForUser: followedSteps.some((step) => step.gate === 'user_approval'),
  };
}

/** Who does the task and how; the caller lays the fields out in its grid. */
export function TaskAssignmentFields({
  departments,
  template,
  choices: { agentList, workflowList, resultSteps },
  onChange,
  outputStepId,
  onOutputStepChange,
}: {
  departments: readonly Department[];
  template: TaskTemplate;
  choices: ReturnType<typeof useTaskTemplateChoices>;
  onChange: (changes: Partial<TaskTemplate>) => void;
  outputStepId: string;
  /** null: it does not matter which step makes the result. */
  onOutputStepChange: ((stepId: string) => void) | null;
}) {
  return (
    <>
      <label className={controlStyles.field}>
        Phòng ban
        <select
          value={template.departmentId}
          onChange={(event) =>
            onChange({
              departmentId: event.target.value,
              assigneeAgentId: undefined,
              workflowId: undefined,
            })
          }
          className={controlStyles.fieldInput}
        >
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
              {department.enabled ? '' : ' (đang tắt)'}
            </option>
          ))}
        </select>
      </label>
      <label className={controlStyles.field}>
        Giao cho
        <select
          value={template.assigneeAgentId ?? ''}
          onChange={(event) =>
            onChange({
              assigneeAgentId: event.target.value === '' ? undefined : event.target.value,
            })
          }
          className={controlStyles.fieldInput}
        >
          <option value="">Trưởng phòng (mặc định)</option>
          {agentList.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {describeRole(agent.role)} – {agent.name}
            </option>
          ))}
        </select>
      </label>
      <label className={controlStyles.field}>
        Quy trình
        <select
          value={
            template.workflowId === undefined
              ? DEFAULT_WORKFLOW
              : (template.workflowId ?? NO_WORKFLOW)
          }
          onChange={(event) => {
            const choice = event.target.value;
            onChange({
              workflowId:
                choice === DEFAULT_WORKFLOW ? undefined : choice === NO_WORKFLOW ? null : choice,
            });
          }}
          className={controlStyles.fieldInput}
        >
          <option value={DEFAULT_WORKFLOW}>Quy trình mặc định của phòng</option>
          {workflowList.map((workflow) => (
            <option key={workflow.id} value={workflow.id}>
              {workflow.name}
            </option>
          ))}
          <option value={NO_WORKFLOW}>Không theo quy trình</option>
        </select>
      </label>
      {onOutputStepChange !== null && resultSteps.length > 1 && (
        <label className={controlStyles.field}>
          Bước làm ra kết quả
          <select
            value={outputStepId}
            onChange={(event) => onOutputStepChange(event.target.value)}
            className={controlStyles.fieldInput}
          >
            <option value="">Tự chọn (bước agent cuối, trừ QC)</option>
            {resultSteps.map((step) => (
              <option key={step.id} value={step.id}>
                {step.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

export function WorkingDirectoryField({
  value,
  onChange,
}: {
  value: string;
  onChange: (directory: string) => void;
}) {
  const { outcome, isPending, performAction } = useActionOutcome();
  return (
    <>
      <div className={styles.directoryRow}>
        <label className={controlStyles.field}>
          Thư mục làm việc
          <input
            type="text"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="Bỏ trống: mỗi lần chạy một thư mục mới"
            className={controlStyles.fieldInput}
          />
        </label>
        <button
          type="button"
          className={controlStyles.secondaryButton}
          disabled={isPending}
          onClick={() =>
            void performAction(pickLocalDirectory, (pick) => {
              if (pick.path !== null) onChange(pick.path);
              return null;
            })
          }
        >
          Chọn thư mục
        </button>
      </div>
      <StatusNotice outcome={outcome} />
    </>
  );
}
