import { describe, expect, it } from 'vitest';
import type { WorkflowStepState } from './entities/workflow';
import { chooseOutputStep } from './output-step';

function step(id: string, overrides: Partial<WorkflowStepState> = {}): WorkflowStepState {
  return {
    id,
    name: id,
    ownerRole: 'dev',
    gate: 'auto',
    onFail: 'stop',
    returnToStepId: null,
    maxRetries: 0,
    requiredOutput: '',
    handoffDepartmentId: null,
    ...overrides,
  };
}

const steps = [
  step('plan', { ownerRole: 'pm' }),
  step('build'),
  step('check', { ownerRole: 'qc', gate: 'qc_pass' }),
  step('release', { ownerRole: 'user', gate: 'user_approval' }),
];

describe('chooseOutputStep', () => {
  it('takes the last agent step that is not QC', () => {
    expect(chooseOutputStep(steps, null)?.id).toBe('build');
  });

  it('prefers the configured step while the workflow has it', () => {
    expect(chooseOutputStep(steps, 'plan')?.id).toBe('plan');
    expect(chooseOutputStep(steps, 'deleted')?.id).toBe('build');
  });
});
