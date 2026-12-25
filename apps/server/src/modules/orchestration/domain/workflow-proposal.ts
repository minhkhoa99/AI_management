import {
  WORKFLOW_MAX_STEPS,
  WORKFLOW_STEP_NAME_MAX_LENGTH,
  workflowProposalSchema,
  workflowProposalStepSchema,
  describeRole,
  isSameRole,
  type AgentRole,
  type StepOwner,
  type WorkflowProposal,
  type WorkflowProposalStep,
} from '@aiteam/contracts';
import { z } from 'zod';
import { EngineUnavailableError } from '../../../shared/errors/app-error';

/** Longer answers are not read at all. */
export const WORKFLOW_PROPOSAL_TEXT_MAX_LENGTH = 200 * 1024;

const WORKFLOW_BLOCK_PATTERN = /<aiteam-workflow>([\s\S]*?)<\/aiteam-workflow>/g;

/** Steps are checked one by one below, after department steps are dropped. */
const answerSchema = z
  .object({
    steps: z.array(z.record(z.string(), z.unknown())).min(1).max(WORKFLOW_MAX_STEPS),
    changes: workflowProposalSchema.shape.changes.default([]),
  })
  .strict();

/** The AI never picks a department to hand off to (it does not know their ids). */
const proposedStepSchema = workflowProposalStepSchema.omit({ id: true, handoffDepartmentId: true });

type RawStep = Record<string, unknown>;

/**
 * Reads the workflow an agent proposed (untrusted text): the last `<aiteam-workflow>` block, parsed
 * strictly. Department steps are dropped (the AI does not know department ids); `fromStepIndex`
 * gives a kept step its old id, once, so tasks sitting on that step are not orphaned. Problems
 * between steps are left for the editor to show.
 */
export function interpretWorkflowProposal(input: {
  finalText: string;
  currentStepIds: readonly string[];
  staffedRoles: ReadonlySet<AgentRole>;
}): Omit<WorkflowProposal, 'basedOnTaskCount'> {
  const answer = readLastBlock(input.finalText);
  const warnings: string[] = [];
  const keptSteps = dropDepartmentSteps(answer.steps, warnings);
  if (keptSteps.length === 0) throw invalidProposal();

  const usedStepIndexes = new Set<number>();
  const steps = keptSteps.map((rawStep): WorkflowProposalStep => {
    const parsed = proposedStepSchema.safeParse(rawStep);
    if (!parsed.success) throw invalidProposal(parsed.error);
    const step = { ...parsed.data, handoffDepartmentId: null };
    const isStaffed = [...input.staffedRoles].some((role) => isSameRole(role, step.ownerRole));
    if (isAgentRole(step.ownerRole) && !isStaffed) {
      warnings.push(
        `Chưa có agent vai ${describeRole(step.ownerRole)} đang bật trong phòng (bước "${step.name}").`,
      );
    }
    const fromStepIndex = step.fromStepIndex;
    const id =
      fromStepIndex === null || usedStepIndexes.has(fromStepIndex)
        ? undefined
        : input.currentStepIds[fromStepIndex];
    if (fromStepIndex === null || id === undefined) return { ...step, fromStepIndex: null };
    usedStepIndexes.add(fromStepIndex);
    return { id, ...step };
  });
  return { steps, changes: answer.changes, warnings };
}

function readLastBlock(finalText: string): z.infer<typeof answerSchema> {
  const parsed = answerSchema.safeParse(readLastJsonBlock(finalText, WORKFLOW_BLOCK_PATTERN));
  if (!parsed.success) throw invalidProposal(parsed.error);
  return parsed.data;
}

/** Removes `department` steps; return targets pointing at them become "stop", later ones shift. */
function dropDepartmentSteps(steps: readonly RawStep[], warnings: string[]): RawStep[] {
  const droppedIndexes: number[] = [];
  steps.forEach((step, index) => {
    if (step.ownerRole !== 'department') return;
    droppedIndexes.push(index);
    warnings.push(
      `Bỏ bước "${describeRawName(step.name)}": AI không được giao bước cho phòng khác.`,
    );
  });
  return steps
    .filter((_step, index) => !droppedIndexes.includes(index))
    .map((step) => {
      const target = step.returnToStepIndex;
      if (typeof target !== 'number') return step;
      if (droppedIndexes.includes(target)) {
        return { ...step, onFail: 'stop', returnToStepIndex: null };
      }
      const shift = droppedIndexes.filter((dropped) => dropped < target).length;
      return { ...step, returnToStepIndex: target - shift };
    });
}

function isAgentRole(owner: StepOwner): boolean {
  return owner !== 'user' && owner !== 'department';
}

function describeRawName(name: unknown): string {
  return typeof name === 'string' ? name.trim().slice(0, WORKFLOW_STEP_NAME_MAX_LENGTH) : '';
}

/** The JSON inside the last block matching `blockPattern` of an agent's answer (untrusted text). */
export function readLastJsonBlock(finalText: string, blockPattern: RegExp): unknown {
  if (finalText.length > WORKFLOW_PROPOSAL_TEXT_MAX_LENGTH) throw invalidProposal();
  const lastBlock = [...finalText.matchAll(blockPattern)].at(-1)?.[1];
  if (lastBlock === undefined) throw invalidProposal();
  try {
    return JSON.parse(lastBlock);
  } catch (error) {
    throw invalidProposal(error);
  }
}

export function invalidProposal(cause?: unknown): EngineUnavailableError {
  return new EngineUnavailableError('AI trả lời sai định dạng. Thử lại.', {
    code: 'AI_PROPOSAL_INVALID',
    cause,
  });
}
