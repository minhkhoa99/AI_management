import {
  N8N_STEP_LIMITS,
  type N8nRequestStatus,
  type N8nStepResult,
  type TaskReviewPolicy,
} from '@aiteam/contracts';
import type { Handover, WaitingRun } from '../handover';

/** The exact body n8n gets. */
export type StepOutcome =
  | ({ ok: true; taskCode?: string } & N8nStepResult)
  | { ok: false; error: { code: string; message: string } };

export interface N8nStepRequestState {
  id: string;
  connectionId: string;
  flowId: string;
  executionId: string;
  waitNode: string;
  waitRound: number;
  /** null: the step was deleted, or the flow named none. */
  stepId: string | null;
  stepName: string;
  /** A secret: it carries n8n's signature. null: the run cannot be answered. */
  encryptedResumeUrl: string | null;
  input: string;
  status: N8nRequestStatus;
  outcome: StepOutcome | null;
  problem: string | null;
  /** What the user asked to change. */
  feedback: string | null;
  taskId: string | null;
  attempts: number;
  /** Nothing happens before this time. */
  runAfter: string | null;
  /** When the work first started; counts for the limit of a day. */
  startedAt: string | null;
  /** Written before the result leaves: from then on n8n may have it. */
  sentAt: string | null;
  createdAt: string;
}

const UNKNOWN_STEP_NAME = '(không rõ bước)';

/** One wait of one run on n8n, from the moment aiteam saw it until n8n has the result. */
export class N8nStepRequest {
  private constructor(private state: N8nStepRequestState) {}

  static restore(state: N8nStepRequestState): N8nStepRequest {
    return new N8nStepRequest({ ...state });
  }

  static receive(input: {
    id: string;
    connectionId: string;
    waitingRun: Omit<WaitingRun, 'items'>;
    handover: Exclude<Handover, { kind: 'foreign' }>;
    step: { id: string; name: string } | undefined;
    encryptedResumeUrl: string | null;
    now: Date;
  }): N8nStepRequest {
    const { id, connectionId, waitingRun, handover, step, encryptedResumeUrl, now } = input;
    const request = new N8nStepRequest({
      id,
      connectionId,
      flowId: waitingRun.flowId,
      executionId: waitingRun.runId,
      waitNode: waitingRun.waitNode,
      waitRound: waitingRun.waitRound,
      stepId: step?.id ?? null,
      stepName: step?.name ?? UNKNOWN_STEP_NAME,
      encryptedResumeUrl,
      input: handover.kind === 'valid' ? handover.input : '',
      status: 'received',
      outcome: null,
      problem: null,
      feedback: null,
      taskId: null,
      attempts: 0,
      runAfter: null,
      startedAt: null,
      sentAt: null,
      createdAt: now.toISOString(),
    });
    if (handover.kind === 'invalid') {
      request.refuse(handover.code, handover.message);
    } else if (step === undefined) {
      request.refuse('STEP_NOT_FOUND', 'Bước việc này không còn trong aiteam.');
    }
    return request;
  }

  get id(): string {
    return this.state.id;
  }

  start(now: Date): void {
    this.state = {
      ...this.state,
      status: 'working',
      startedAt: this.state.startedAt ?? now.toISOString(),
      runAfter: null,
      problem: null,
    };
  }

  /** Back in line, not before `until`. */
  postpone(until: Date, problem: string, { countsAttempt }: { countsAttempt: boolean }): void {
    this.state = {
      ...this.state,
      status: 'received',
      runAfter: until.toISOString(),
      problem,
      attempts: this.state.attempts + (countsAttempt ? 1 : 0),
    };
  }

  complete(result: N8nStepResult, reviewPolicy: TaskReviewPolicy): void {
    const outcome: StepOutcome = { ok: true, ...result };
    if (Buffer.byteLength(JSON.stringify(outcome)) > N8N_STEP_LIMITS.resultBytes) {
      this.refuse('RESULT_TOO_LARGE', 'Kết quả quá 1 MB.');
      return;
    }
    this.state = {
      ...this.state,
      status: reviewPolicy === 'final_review' ? 'waiting_approval' : 'returning',
      outcome,
      problem: null,
      runAfter: null,
    };
  }

  /** The flow gets ok = false; without an address nobody can tell it. */
  refuse(code: string, message: string): void {
    this.state = {
      ...this.state,
      status: this.state.encryptedResumeUrl === null ? 'abandoned' : 'returning',
      outcome: { ok: false, error: { code, message } },
      problem: message,
      runAfter: null,
    };
  }

  toState(): N8nStepRequestState {
    return { ...this.state };
  }
}
