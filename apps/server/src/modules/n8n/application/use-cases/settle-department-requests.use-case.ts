import { Inject, Injectable } from '@nestjs/common';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { formatTaskCode } from '../../../orchestration/domain/entities/task';
import {
  TASK_REPOSITORY,
  type TaskRepository,
} from '../../../orchestration/domain/repositories/task.repository';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';

/**
 * Decides once per task what its flow gets. Everything is read from the database, so a task that
 * ended just before the app stopped is decided after a restart.
 */
@Injectable()
export class SettleDepartmentRequestsUseCase {
  constructor(
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  settleDepartmentRequests(): void {
    for (const request of this.requestRepository.listRequestsInDepartments()) {
      if (!this.settleRequest(request)) continue;
      this.requestRepository.updateRequest(request);
      this.logger.info(
        { requestId: request.id, status: request.toState().status },
        'n8n work of a department ended',
      );
    }
  }

  /** false while the task still goes on. */
  private settleRequest(request: N8nStepRequest): boolean {
    const { taskId } = request.toState();
    const task = taskId === null ? undefined : this.taskRepository.findTaskById(taskId)?.toState();
    if (task === undefined) {
      request.refuse('TASK_DELETED', 'Task của bước này đã bị xoá.');
      return true;
    }
    const taskCode = formatTaskCode(task.sequenceNumber);
    switch (task.status) {
      case 'succeeded':
        request.returnTaskResult();
        return true;
      case 'failed':
        request.refuse('TASK_FAILED', `Task ${taskCode} không hoàn thành.`);
        return true;
      case 'cancelled':
        request.refuse('TASK_CANCELLED', `Task ${taskCode} đã bị huỷ.`);
        return true;
      default:
        return false;
    }
  }
}
