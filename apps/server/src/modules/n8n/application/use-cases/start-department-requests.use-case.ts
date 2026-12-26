import { Inject, Injectable } from '@nestjs/common';
import { AppError, ConflictError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { CreateTaskUseCase } from '../../../orchestration/application/use-cases/create-task.use-case';
import { OldTaskWorkspaces } from '../../../orchestration/application/use-cases/old-task-workspaces';
import type { N8nStep } from '../../domain/entities/n8n-step';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { StepRequestQueue } from './step-request-queue';

const PROBLEM_RETRY_DELAY_MS = 60_000;
/** The step was edited, or its work skipped, while the task was being prepared. */
const REQUEST_CHANGED = 'N8N_REQUEST_CHANGED';

/** Creates the task of each piece of work a department may start now. */
@Injectable()
export class StartDepartmentRequestsUseCase {
  private passInProgress = false;

  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly requestQueue: StepRequestQueue,
    private readonly createTaskUseCase: CreateTaskUseCase,
    private readonly oldTaskWorkspaces: OldTaskWorkspaces,
  ) {}

  /** A step that cannot start never holds the others back. */
  async startDepartmentRequests(): Promise<void> {
    if (this.passInProgress) return;
    this.passInProgress = true;
    try {
      for (const { step, request } of this.requestQueue.listStartable('department', new Date())) {
        if (await this.startRequest(step, request.id)) {
          await this.oldTaskWorkspaces.releaseOldWorkspaces((keptTasks) =>
            this.requestRepository.listTaskIdsToRelease(step.id, keptTasks),
          );
        }
      }
    } finally {
      this.passInProgress = false;
    }
  }

  private async startRequest(step: N8nStep, requestId: string): Promise<boolean> {
    if (step.runner.kind !== 'department') return false;
    const { task, outputStepId } = step.runner;
    try {
      await this.createTaskUseCase.createTask(
        { ...task, title: step.name, description: step.instructions },
        {
          reviewPolicy: step.reviewPolicy,
          outputStepId,
          isTrial: false,
          recordTaskInTransaction: (taskId) => {
            // Preparing the task waited for the file system: look again before committing to it.
            const request = this.requestRepository.findRequest(requestId);
            const currentStep = this.stepRepository.findStep(step.id);
            if (
              request?.toState().status !== 'received' ||
              JSON.stringify(currentStep) !== JSON.stringify(step)
            ) {
              throw new ConflictError('Bước việc vừa thay đổi.', { code: REQUEST_CHANGED });
            }
            request.startTask(taskId, new Date());
            this.requestRepository.updateRequest(request);
            this.stepRepository.recordProblem(step.id, null);
          },
        },
      );
      this.logger.info({ requestId, stepId: step.id }, 'n8n work became a task');
      return true;
    } catch (error) {
      if (error instanceof AppError && error.code === REQUEST_CHANGED) return false;
      this.logger.warn({ err: error, requestId, stepId: step.id }, 'n8n work got no task');
      this.recordProblem(
        step.id,
        requestId,
        error instanceof AppError ? error.message : 'Lỗi không xác định khi tạo task (xem log).',
      );
      return false;
    }
  }

  private recordProblem(stepId: string, requestId: string, problem: string): void {
    this.stepRepository.recordProblem(stepId, problem);
    const request = this.requestRepository.findRequest(requestId);
    if (request?.toState().status !== 'received') return;
    request.postpone(new Date(Date.now() + PROBLEM_RETRY_DELAY_MS), problem, {
      countsAttempt: false,
    });
    this.requestRepository.updateRequest(request);
  }
}
