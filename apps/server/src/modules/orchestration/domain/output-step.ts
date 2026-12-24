import type { WorkflowStepState } from './entities/workflow';

/**
 * The step that makes the result of a scheduled task, where a rejected result goes back to: the
 * configured one while the workflow still has it, else the last agent step that is not QC.
 */
export function chooseOutputStep(
  steps: readonly WorkflowStepState[],
  configuredStepId: string | null,
): WorkflowStepState | undefined {
  return (
    steps.find((step) => step.id === configuredStepId) ??
    steps.findLast(canMakeResult) ??
    steps.at(0)
  );
}

export function canMakeResult(step: Pick<WorkflowStepState, 'ownerRole' | 'gate'>): boolean {
  return !['user', 'department', 'qc'].includes(step.ownerRole) && step.gate !== 'qc_pass';
}
