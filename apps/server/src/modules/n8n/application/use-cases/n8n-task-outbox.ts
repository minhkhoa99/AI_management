import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { N8nResultFormat } from '@aiteam/contracts';
import { AppError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  OUTBOX_FILES,
  type OutboxFiles,
} from '../../../automation/application/ports/delivery.ports';
import {
  OUTBOX_CORRECTIONS,
  OUTBOX_FOLDER,
  type OutboxResult,
  type TaskOutbox,
} from '../../../orchestration/application/ports/task-outbox.port';
import { TaskOutboxGate } from '../../../orchestration/application/use-cases/task-outbox-gate';
import { formatTaskCode } from '../../../orchestration/domain/entities/task';
import {
  TASK_REPOSITORY,
  type TaskRepository,
} from '../../../orchestration/domain/repositories/task.repository';
import { describeResultFields, quoteFlowInput } from '../../domain/answer-prompt';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { invalidResult, readResultFile } from '../../domain/step-result';

const RESULT_FILE = `${OUTBOX_FOLDER}/result.json`;

/** What a task made for a flow is given, and what it hands back: checked before anyone approves. */
@Injectable()
export class N8nTaskOutbox implements TaskOutbox, OnModuleInit {
  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
    @Inject(OUTBOX_FILES) private readonly outboxFiles: OutboxFiles,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly outboxGate: TaskOutboxGate,
  ) {}

  onModuleInit(): void {
    this.outboxGate.connectOutbox(this);
  }

  ownsTask(taskId: string): boolean {
    return this.requestRepository.findRequestOfTask(taskId) !== undefined;
  }

  describeInput(taskId: string): string | null {
    const request = this.requestRepository.findRequestOfTask(taskId);
    return request === undefined ? null : quoteFlowInput(request.toState().input);
  }

  openOutbox(taskId: string): boolean {
    return this.requestRepository.openOutbox(taskId);
  }

  describeOutbox(taskId: string): string | null {
    const open = this.findOpenRequest(taskId);
    if (open === undefined) return null;
    const content =
      open.format.kind === 'text'
        ? '{"text": "nội dung kết quả"}'
        : `{"text": "tóm tắt kết quả", "data": {…}}. Trong "data", ${describeResultFields(open.format)}`;
    return [
      `Kết quả của task: ghi file ${RESULT_FILE} (trong thư mục hiện tại) là một đối tượng JSON dạng ${content}`,
      'Nền tảng tự trả kết quả này cho luồng tự động đang chờ, sau khi task hoàn thành. KHÔNG tự gửi đi đâu; ghi file này không phải việc nhạy cảm nên không cần xin duyệt.',
    ].join('\n');
  }

  collectOutbox(input: {
    taskId: string;
    worktreePath: string;
    workDirectory: string;
  }): Promise<OutboxResult> {
    return Promise.resolve(this.takeResult(input));
  }

  private takeResult(input: {
    taskId: string;
    worktreePath: string;
    workDirectory: string;
  }): OutboxResult {
    const open = this.findOpenRequest(input.taskId);
    const task = this.taskRepository.findTaskById(input.taskId);
    if (open === undefined || task === undefined) {
      return { accepted: true, detail: 'không có luồng nào chờ' };
    }
    const { request, format } = open;
    try {
      const content = this.outboxFiles.readOutboxFile(
        input.worktreePath,
        input.workDirectory,
        RESULT_FILE,
      );
      if (content === null) throw invalidResult(`Chưa có file ${RESULT_FILE}.`);
      request.captureTaskResult(
        readResultFile(content, format),
        formatTaskCode(task.toState().sequenceNumber),
      );
      this.requestRepository.updateRequest(request);
      return { accepted: true, detail: 'kết quả cho luồng n8n' };
    } catch (error) {
      if (!(error instanceof AppError)) {
        this.logger.warn({ err: error, taskId: input.taskId }, 'result could not be read');
      }
      const mayCorrect = request.rejectTaskResult(OUTBOX_CORRECTIONS);
      this.requestRepository.updateRequest(request);
      return {
        accepted: false,
        problem: error instanceof AppError ? error.message : 'Không đọc được kết quả (xem log).',
        givesUp: !mayCorrect,
      };
    }
  }

  /** undefined once the flow has its answer: working on the task again returns nothing more. */
  private findOpenRequest(
    taskId: string,
  ): { request: N8nStepRequest; format: N8nResultFormat } | undefined {
    const request = this.requestRepository.findRequestOfTask(taskId);
    const state = request?.toState();
    if (request === undefined || state?.status !== 'working' || state.stepId === null) {
      return undefined;
    }
    const step = this.stepRepository.findStep(state.stepId);
    return step === undefined ? undefined : { request, format: step.result };
  }
}
