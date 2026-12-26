import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TaskSchedulerLoop } from '../../../orchestration/infrastructure/adapters/task-scheduler.loop';
import { AnswerStepRequestsUseCase } from '../../application/use-cases/answer-step-requests.use-case';
import { SettleDepartmentRequestsUseCase } from '../../application/use-cases/settle-department-requests.use-case';
import { StartDepartmentRequestsUseCase } from '../../application/use-cases/start-department-requests.use-case';
import { ReceiveHandoversUseCase } from '../../application/use-cases/receive-handovers.use-case';
import { ReturnStepResultsUseCase } from '../../application/use-cases/return-step-results.use-case';

/**
 * Joins the task scheduler's loop, which starts only after the startup recovery. Nothing that asks
 * n8n or an AI is waited for: a slow server must not hold up tasks and schedules.
 */
@Injectable()
export class N8nHandoversTrigger implements OnModuleInit {
  constructor(
    private readonly taskSchedulerLoop: TaskSchedulerLoop,
    private readonly receiveHandoversUseCase: ReceiveHandoversUseCase,
    private readonly answerStepRequestsUseCase: AnswerStepRequestsUseCase,
    private readonly settleDepartmentRequestsUseCase: SettleDepartmentRequestsUseCase,
    private readonly startDepartmentRequestsUseCase: StartDepartmentRequestsUseCase,
    private readonly returnStepResultsUseCase: ReturnStepResultsUseCase,
  ) {}

  onModuleInit(): void {
    this.taskSchedulerLoop.addPassPreparation(() => {
      void this.receiveHandoversUseCase.receiveHandovers();
      void this.returnStepResultsUseCase.returnResults();
      return Promise.resolve();
    });
    this.taskSchedulerLoop.addPassPreparation(() => {
      this.answerStepRequestsUseCase.startAnswering();
      return Promise.resolve();
    });
    this.taskSchedulerLoop.addPassPreparation(() => {
      this.settleDepartmentRequestsUseCase.settleDepartmentRequests();
      return this.startDepartmentRequestsUseCase.startDepartmentRequests();
    });
  }
}
