/* eslint-disable id-denylist -- `data` is a field name flows on n8n read */
import { Inject, Injectable } from '@nestjs/common';
import {
  type DecideN8nStepRequest,
  N8N_LISTED_REQUESTS,
  type N8nStepRequest as N8nStepRequestDto,
  type N8nStepRequestQuery,
} from '@aiteam/contracts';
import { ConflictError, NotFoundError } from '../../../../shared/errors/app-error';
import {
  TASK_REPOSITORY,
  type TaskRepository,
} from '../../../orchestration/domain/repositories/task.repository';
import { formatTaskCode } from '../../../orchestration/domain/entities/task';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { ReturnStepResultsUseCase } from './return-step-results.use-case';

@Injectable()
export class ListStepRequestsUseCase {
  constructor(
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
  ) {}

  listStepRequests(query: N8nStepRequestQuery): N8nStepRequestDto[] {
    return this.findRequests(query).map((request) => this.presentRequest(request));
  }

  private findRequests(query: N8nStepRequestQuery): N8nStepRequest[] {
    if ('status' in query) return this.requestRepository.listRequestsWaitingApproval();
    if ('taskId' in query) {
      const request = this.requestRepository.findRequestOfTask(query.taskId);
      return request === undefined ? [] : [request];
    }
    const { connectionId, flowId } = query;
    return flowId === undefined
      ? this.requestRepository.listOpenRequestsOfConnection(connectionId)
      : this.requestRepository.listRequestsOfFlow(connectionId, flowId, N8N_LISTED_REQUESTS);
  }

  /** Never the address the result goes to. */
  private presentRequest(request: N8nStepRequest): N8nStepRequestDto {
    const { outcome, problem, taskId, ...state } = request.toState();
    const task = taskId === null ? undefined : this.taskRepository.findTaskById(taskId);
    return {
      id: state.id,
      connectionId: state.connectionId,
      flowId: state.flowId,
      executionId: state.executionId,
      stepId: state.stepId,
      stepName: state.stepName,
      status: state.status,
      input: state.input,
      result: outcome?.ok === true ? { text: outcome.text, data: outcome.data } : null,
      problem: problem ?? (outcome?.ok === false ? outcome.error.message : null),
      task:
        task === undefined
          ? null
          : { id: task.id, code: formatTaskCode(task.toState().sequenceNumber) },
      createdAt: state.createdAt,
    };
  }
}

@Injectable()
export class DecideStepRequestUseCase {
  constructor(
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    private readonly returnStepResults: ReturnStepResultsUseCase,
  ) {}

  decideStepRequest(requestId: string, { decision, note }: DecideN8nStepRequest): void {
    const request = this.requestRepository.findRequest(requestId);
    if (request === undefined) {
      throw new NotFoundError('Không tìm thấy việc này.', { code: 'N8N_REQUEST_NOT_FOUND' });
    }
    if (this.returnStepResults.isSending(requestId)) {
      throw new ConflictError('Đang gửi kết quả về n8n. Chờ vài giây rồi xem lại.', {
        code: 'N8N_RESULT_SENDING',
      });
    }
    if (decision === 'approve') request.approve();
    else if (decision === 'redo') request.sendBack(note);
    else request.skip(note);
    this.requestRepository.updateRequest(request);
  }
}
