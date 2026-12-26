import type { N8nStepRequest } from '../entities/n8n-step-request';

export const N8N_STEP_REQUEST_REPOSITORY = Symbol('N8N_STEP_REQUEST_REPOSITORY');

export interface N8nStepRequestRepository {
  /** Does nothing when this wait of this run was written down before. */
  /** false: this wait was written down before. */
  insertRequest(request: N8nStepRequest): boolean;
  findRequest(requestId: string): N8nStepRequest | undefined;
  updateRequest(request: N8nStepRequest): void;
  /** Open: neither returned nor abandoned. */
  hasOpenRequestOfRun(connectionId: string, executionId: string): boolean;
  hasOpenRequestOfConnection(connectionId: string): boolean;
  hasOpenRequestOfStep(stepId: string): boolean;
  hasRequestInWork(stepId: string): boolean;
  /** The next one of the step in line, even when it must still wait. */
  findOldestReceived(stepId: string): N8nStepRequest | undefined;
  countStartedSince(stepId: string, since: string): number;
  /** The step changed: what waited for a limit or an engine may start now. */
  clearWaits(stepId: string): void;
  /** Work of departments that is a task, or was one until it was deleted. */
  listRequestsInDepartments(): N8nStepRequest[];
  findRequestOfTask(taskId: string): N8nStepRequest | undefined;
  /** true once per task (see TaskOutbox.openOutbox). */
  openOutbox(taskId: string): boolean;
  /** Finished tasks of the step that still have a worktree, except the newest `keptTasks`. */
  listTaskIdsToRelease(stepId: string, keptTasks: number): string[];
  /** Outcomes to send now, oldest first. */
  listReturning(now: string): N8nStepRequest[];
  /** Newest first. */
  listRequestsOfFlow(connectionId: string, flowId: string, limit: number): N8nStepRequest[];
  /** Oldest first. */
  listOpenRequestsOfConnection(connectionId: string): N8nStepRequest[];
  /** Oldest first. */
  listRequestsWaitingApproval(): N8nStepRequest[];
  /** Work an AI had not finished when the app stopped goes back in line. */
  requeueInterruptedAnswers(): void;
}
