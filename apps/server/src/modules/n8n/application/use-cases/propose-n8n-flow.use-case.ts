import { Inject, Injectable } from '@nestjs/common';
import type { N8nFlowDraft, N8nFlowProposal, ProposeN8nFlowRequest } from '@aiteam/contracts';
import { AppError, EngineUnavailableError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  ONE_SHOT_AGENT_RUNNER,
  type OneShotAgentRunner,
} from '../../../orchestration/application/ports/task-execution.ports';
import { describeDraft, findDraftProblems } from '../../domain/flow-draft';
import { buildFlowProposalPrompt, readFlowProposal } from '../../domain/flow-proposal';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import { requireN8nConnection } from './n8n-connection-lookup';

const PROPOSAL_INVALID = 'AI_PROPOSAL_INVALID';
/** Browsers give up on an answer after 5 minutes, and one question may take 3. */
const SECOND_QUESTION_DEADLINE_MS = 100_000;

/**
 * AI drafts a flow, or changes a draft. Read-only and offline, one run per connection at a time;
 * nothing is saved or sent to n8n. Never logs the goal, the prompt or the answer.
 */
@Injectable()
export class ProposeN8nFlowUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(ONE_SHOT_AGENT_RUNNER) private readonly agentRunner: OneShotAgentRunner,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  /** A draft that cannot be used goes back to the AI once, with what is wrong. */
  async proposeN8nFlow(
    connectionId: string,
    request: ProposeN8nFlowRequest,
    signal: AbortSignal,
  ): Promise<N8nFlowProposal> {
    requireN8nConnection(this.connectionRepository, connectionId);
    const startedAt = Date.now();
    let attempt = await this.askForFlow(connectionId, request, [], signal);
    let questionCount = 1;
    if (attempt.draft === null && Date.now() - startedAt < SECOND_QUESTION_DEADLINE_MS) {
      attempt = await this.askForFlow(connectionId, request, attempt.problems, signal);
      questionCount = 2;
    }
    this.logger.info(
      {
        connectionId,
        provider: request.provider,
        questionCount,
        stepCount: attempt.draft?.nodes.length ?? null,
      },
      'n8n flow proposal answered',
    );
    if (attempt.draft === null) {
      throw new EngineUnavailableError(
        `AI chưa dựng được luồng dùng được. ${attempt.problems[0] ?? ''} Thử lại hoặc mô tả rõ hơn.`,
        { code: PROPOSAL_INVALID, hasPrivateMessage: true },
      );
    }
    return describeDraft(attempt.draft);
  }

  private async askForFlow(
    connectionId: string,
    { goal, revision, provider, connectionId: apiConnectionId, model }: ProposeN8nFlowRequest,
    problems: readonly string[],
    signal: AbortSignal,
  ): Promise<{ draft: N8nFlowDraft; problems: [] } | { draft: null; problems: string[] }> {
    const savedSteps = this.stepRepository.listSteps();
    const answer = await this.agentRunner.askAgentOnce({
      snapshot: {
        agentId: 'n8n-flow-proposal',
        provider,
        connectionId: apiConnectionId ?? null,
        model: model ?? null,
        accessLevel: 'read_only',
        networkAccess: false,
      },
      prompt: buildFlowProposalPrompt({ goal, revision, savedSteps, problems }),
      runKey: `n8n-flow:${connectionId}`,
      signal,
    });
    try {
      const draft = readFlowProposal(answer);
      const found = findDraftProblems(draft, {
        savedStepIds: new Set(savedSteps.map(({ id }) => id)),
        allowsNewSteps: true,
      });
      return found.length === 0 ? { draft, problems: [] } : { draft: null, problems: found };
    } catch (error) {
      if (error instanceof AppError && error.code === PROPOSAL_INVALID) {
        return { draft: null, problems: ['Câu trả lời không đúng định dạng khối <aiteam-flow>.'] };
      }
      throw error;
    }
  }
}
