import type { N8nStep } from '../entities/n8n-step';

export const N8N_STEP_REPOSITORY = Symbol('N8N_STEP_REPOSITORY');

export interface N8nStepRepository {
  findStep(stepId: string): N8nStep | undefined;
}
