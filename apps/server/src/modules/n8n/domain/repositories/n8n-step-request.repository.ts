import type { N8nStepRequest } from '../entities/n8n-step-request';

export const N8N_STEP_REQUEST_REPOSITORY = Symbol('N8N_STEP_REQUEST_REPOSITORY');

export interface N8nStepRequestRepository {
  /** Does nothing when this wait of this run was written down before. */
  insertRequest(request: N8nStepRequest): void;
  /** Neither returned nor abandoned. */
  hasOpenRequestOfRun(connectionId: string, executionId: string): boolean;
}
