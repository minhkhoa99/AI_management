import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { canRunWithoutTools, type N8nStepResult, type N8nStepRunner } from '@aiteam/contracts';
import { AppError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  AgentSessionSupervisor,
  type TerminalEngineEvent,
} from '../../../../shared/runtime/agent-session-supervisor';
import {
  AGENT_RUN_PREPARER,
  type AgentRunPreparer,
} from '../../../orchestration/application/ports/task-execution.ports';
import {
  buildQuotaWaitNote,
  QuotaWaitPlanner,
} from '../../../orchestration/application/use-cases/quota-wait-planner';
import type { EngineSnapshot } from '../../../orchestration/domain/entities/task';
import {
  SAMPLE_WORKSPACE_FACTORY,
  type SampleWorkspaceFactory,
} from '../../../providers/application/ports/sample-workspace.port';
import { buildAnswerPrompt } from '../../domain/answer-prompt';
import type { N8nStep } from '../../domain/entities/n8n-step';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { readStepResult, RESULT_INVALID } from '../../domain/step-result';
import { StepRequestQueue } from './step-request-queue';

const SESSIONS_AT_ONCE = 2;
const SESSION_LIMIT_MS = 10 * 60_000;
/** Waits before the second and third try. */
const RETRY_DELAYS_MS = [30_000, 120_000];

type AnswerRunner = Extract<N8nStepRunner, { kind: 'answer' }>;
type SessionEnd =
  | { kind: 'answered'; text: string }
  | { kind: 'failed'; code: string; message: string; retryable: boolean }
  /** The app is stopping: the work starts over with the next start. */
  | { kind: 'interrupted' };
type AnswerEnd =
  Exclude<SessionEnd, { kind: 'answered' }> | { kind: 'done'; result: N8nStepResult };

/** The engine of a step that answers alone, as a session needs it: read-only and offline. */
export function describeAnswerEngine(runner: AnswerRunner): EngineSnapshot {
  return {
    agentId: 'n8n-answer',
    provider: runner.provider,
    connectionId: runner.connectionId ?? null,
    model: runner.model ?? null,
    accessLevel: 'read_only',
    networkAccess: false,
  };
}

/**
 * An AI answers what a flow handed over, in an empty throw-away folder and without any tool where
 * the engine can. Never logs the input, the prompt or the answer.
 */
@Injectable()
export class AnswerStepRequestsUseCase implements OnModuleInit {
  private readonly requestsInWork = new Set<string>();

  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(AGENT_RUN_PREPARER) private readonly runPreparer: AgentRunPreparer,
    @Inject(SAMPLE_WORKSPACE_FACTORY) private readonly workspaceFactory: SampleWorkspaceFactory,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly sessionSupervisor: AgentSessionSupervisor,
    private readonly quotaWaitPlanner: QuotaWaitPlanner,
    private readonly requestQueue: StepRequestQueue,
  ) {}

  onModuleInit(): void {
    this.requestRepository.requeueInterruptedAnswers();
  }

  /** Starts what may start now and does not wait for the answers. */
  startAnswering(): void {
    if (this.requestsInWork.size >= SESSIONS_AT_ONCE) return;
    const now = new Date();
    for (const { step, request } of this.requestQueue.listStartable('answer', now)) {
      if (this.requestsInWork.size >= SESSIONS_AT_ONCE) return;
      if (step.runner.kind !== 'answer') continue;
      request.start(now);
      this.requestRepository.updateRequest(request);
      this.requestsInWork.add(request.id);
      void this.answerRequest(step, step.runner, request);
    }
  }

  /** Never rejects. */
  private async answerRequest(
    step: N8nStep,
    runner: AnswerRunner,
    request: N8nStepRequest,
  ): Promise<void> {
    try {
      const end = await this.askUntilUsable(step, runner, request);
      if (end.kind === 'interrupted') return;
      const quotaWait =
        end.kind === 'failed' && end.code === 'RATE_LIMITED'
          ? await this.quotaWaitPlanner.planQuotaWait({
              provider: runner.provider,
              model: runner.model ?? null,
            })
          : null;
      this.updateInWork(request.id, (current) => {
        if (end.kind === 'done') {
          // The user may have asked for approval while the AI was answering.
          const policies = [step, this.stepRepository.findStep(step.id)].map(
            (known) => known?.reviewPolicy,
          );
          current.complete(
            end.result,
            policies.includes('final_review') ? 'final_review' : 'unattended',
          );
        } else if (quotaWait !== null) {
          current.postpone(new Date(quotaWait.runAfter), buildQuotaWaitNote(quotaWait), {
            countsAttempt: false,
          });
        } else {
          this.retryOrRefuse(current, end);
        }
      });
    } catch (error) {
      this.logger.error({ err: error, requestId: request.id }, 'n8n work crashed');
      this.updateInWork(request.id, (current) =>
        current.refuse('INTERNAL', 'Lỗi nội bộ khi AI trả lời (xem log).'),
      );
    } finally {
      this.requestsInWork.delete(request.id);
      this.quotaWaitPlanner.requestQuotaRefreshAfterTurn(runner.provider);
    }
  }

  private retryOrRefuse(
    request: N8nStepRequest,
    { code, message, retryable }: Extract<SessionEnd, { kind: 'failed' }>,
  ): void {
    const delay = retryable ? RETRY_DELAYS_MS[request.toState().attempts] : undefined;
    if (delay === undefined) request.refuse(code, message);
    else request.postpone(new Date(Date.now() + delay), message, { countsAttempt: true });
  }

  private updateInWork(requestId: string, change: (request: N8nStepRequest) => void): void {
    // Read again: minutes may have passed.
    const request = this.requestRepository.findRequest(requestId);
    if (request?.toState().status !== 'working') return;
    change(request);
    this.requestRepository.updateRequest(request);
    this.logger.info({ requestId, status: request.toState().status }, 'n8n work answered');
  }

  /** An answer that does not fit goes back to the AI once, with what is wrong. */
  private async askUntilUsable(
    step: N8nStep,
    runner: AnswerRunner,
    request: N8nStepRequest,
  ): Promise<AnswerEnd> {
    const { input, feedback, outcome } = request.toState();
    let previousAnswer = outcome?.ok === true ? outcome.text : null;
    let problem: string | null = null;
    for (let question = 1; ; question += 1) {
      const prompt = buildAnswerPrompt({
        instructions: step.instructions,
        input,
        result: step.result,
        previousAnswer,
        feedback,
        problem,
      });
      const end = await this.askEngine(runner, request.id, prompt);
      if (end.kind !== 'answered') return end;
      try {
        return { kind: 'done', result: readStepResult(end.text, step.result) };
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== RESULT_INVALID) throw error;
        if (question === 2) {
          return {
            kind: 'failed',
            code: 'RESULT_INVALID',
            message: `AI trả kết quả sai dạng: ${error.message}`,
            retryable: false,
          };
        }
        previousAnswer = end.text;
        problem = error.message;
      }
    }
  }

  private askEngine(runner: AnswerRunner, requestId: string, prompt: string): Promise<SessionEnd> {
    let prepared: ReturnType<AgentRunPreparer['prepareAgentRun']>;
    try {
      prepared = this.runPreparer.prepareAgentRun(describeAnswerEngine(runner));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const { code, message, retryable } = error;
      return Promise.resolve({ kind: 'failed', code, message, retryable });
    }
    const { engine, model, permissions, apiConnection } = prepared;
    const workspace = this.workspaceFactory.createSampleWorkspace({ withReadme: false });
    return new Promise((resolve) => {
      let lastMessage: string | null = null;
      let isOverTime = false;
      const sessionId = this.sessionSupervisor.startSupervisedSession({
        ownerLabel: `n8n-request:${requestId}`,
        openSession: (signal) =>
          engine.startSession(
            {
              prompt,
              workingDirectory: workspace.directory,
              workspaceRoot: null,
              model,
              permissions,
              resumeSessionRef: null,
              apiConnection,
              withoutTools: canRunWithoutTools(runner.provider),
            },
            signal,
          ),
        receiveSessionEvent: (event) => {
          if (event.kind === 'message') lastMessage = event.text;
        },
        finishSession: (terminalEvent) => {
          clearTimeout(timer);
          resolve(describeEnd(terminalEvent, lastMessage, isOverTime));
          // Last: a folder that cannot be removed must not lose the answer.
          workspace.disposeSampleWorkspace();
        },
      });
      const timer = setTimeout(() => {
        isOverTime = true;
        this.sessionSupervisor.cancelSupervisedSession(sessionId);
      }, SESSION_LIMIT_MS);
      timer.unref();
    });
  }
}

function describeEnd(
  terminalEvent: TerminalEngineEvent,
  lastMessage: string | null,
  isOverTime: boolean,
): SessionEnd {
  if (terminalEvent.kind === 'completed') {
    return { kind: 'answered', text: terminalEvent.summary ?? lastMessage ?? '' };
  }
  if (terminalEvent.kind === 'cancelled') {
    return isOverTime
      ? {
          kind: 'failed',
          code: 'ANSWER_TIMEOUT',
          message: 'AI không trả lời trong 10 phút.',
          retryable: false,
        }
      : { kind: 'interrupted' };
  }
  const { code, message, retryable } = terminalEvent;
  return { kind: 'failed', code, message, retryable };
}
