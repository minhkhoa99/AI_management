import type { N8nStep } from '../entities/n8n-step';

export const N8N_STEP_REPOSITORY = Symbol('N8N_STEP_REPOSITORY');

export interface N8nStepRepository {
  /** Oldest first. */
  listSteps(): N8nStep[];
  findStep(stepId: string): N8nStep | undefined;
  insertStep(step: N8nStep): void;
  updateStep(step: N8nStep): void;
  deleteStep(stepId: string): void;
  /** Why the last piece of work could not start; null: it did. */
  recordProblem(stepId: string, problem: string | null): void;
}
