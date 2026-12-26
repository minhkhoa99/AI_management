import { Inject, Injectable } from '@nestjs/common';
import type { N8nStep as N8nStepDto, SaveN8nStepRequest } from '@aiteam/contracts';
import { ConflictError, NotFoundError } from '../../../../shared/errors/app-error';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import {
  AGENT_RUN_PREPARER,
  type AgentRunPreparer,
} from '../../../orchestration/application/ports/task-execution.ports';
import { TaskTemplatePolicy } from '../../../orchestration/application/use-cases/task-template-policy';
import type { N8nStep } from '../../domain/entities/n8n-step';
import { describeClipboard } from '../../domain/handover-nodes';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { describeAnswerEngine } from './answer-step-requests.use-case';

function requireStep(repository: N8nStepRepository, stepId: string): N8nStep {
  const step = repository.findStep(stepId);
  if (step === undefined) {
    throw new NotFoundError('Không tìm thấy bước việc.', { code: 'N8N_STEP_NOT_FOUND' });
  }
  return step;
}

function toN8nStepDto(step: N8nStep): N8nStepDto {
  return { ...step, clipboard: describeClipboard({ stepId: step.id, stepName: step.name }) };
}

@Injectable()
export class ListN8nStepsUseCase {
  constructor(@Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository) {}

  listN8nSteps(): N8nStepDto[] {
    return this.stepRepository.listSteps().map(toN8nStepDto);
  }
}

@Injectable()
export class SaveN8nStepUseCase {
  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(AGENT_RUN_PREPARER) private readonly runPreparer: AgentRunPreparer,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    private readonly templatePolicy: TaskTemplatePolicy,
  ) {}

  async createN8nStep(request: SaveN8nStepRequest): Promise<N8nStepDto> {
    await this.requireUsableRunner(request);
    const step = { ...request, id: this.idGenerator.generateId(), problem: null };
    this.stepRepository.insertStep(step);
    return toN8nStepDto(step);
  }

  async updateN8nStep(stepId: string, request: SaveN8nStepRequest): Promise<N8nStepDto> {
    requireStep(this.stepRepository, stepId);
    await this.requireUsableRunner(request);
    const current = requireStep(this.stepRepository, stepId);
    if (
      current.runner.kind !== request.runner.kind &&
      this.requestRepository.hasOpenRequestOfStep(stepId)
    ) {
      throw busyStep('đổi người làm');
    }
    const step = { ...request, id: stepId, problem: null };
    this.stepRepository.updateStep(step);
    this.requestRepository.clearWaits(stepId);
    return toN8nStepDto(step);
  }

  /** Finds mistakes while the user is still at the form. */
  private async requireUsableRunner({ runner }: SaveN8nStepRequest): Promise<void> {
    if (runner.kind === 'answer') {
      this.runPreparer.prepareAgentRun(describeAnswerEngine(runner));
      return;
    }
    await this.templatePolicy.requireUsableTemplate(runner.task, {
      outputStepId: runner.outputStepId,
      writesResult: true,
    });
  }
}

@Injectable()
export class DeleteN8nStepUseCase {
  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
  ) {}

  deleteN8nStep(stepId: string): void {
    requireStep(this.stepRepository, stepId);
    if (this.requestRepository.hasOpenRequestOfStep(stepId)) throw busyStep('xoá bước');
    this.stepRepository.deleteStep(stepId);
  }
}

function busyStep(change: string): ConflictError {
  return new ConflictError(
    `Bước này còn việc chưa trả kết quả cho n8n. Chờ xong hoặc bỏ các việc đó trước khi ${change}.`,
    { code: 'N8N_STEP_BUSY' },
  );
}
