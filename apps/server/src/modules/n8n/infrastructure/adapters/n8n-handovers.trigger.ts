import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TaskSchedulerLoop } from '../../../orchestration/infrastructure/adapters/task-scheduler.loop';
import { AnswerStepRequestsUseCase } from '../../application/use-cases/answer-step-requests.use-case';
import { ReceiveHandoversUseCase } from '../../application/use-cases/receive-handovers.use-case';
import { ReturnStepResultsUseCase } from '../../application/use-cases/return-step-results.use-case';

/**
 * Joins the task scheduler's loop, which starts only after the startup recovery. Nothing here is
 * waited for: a slow n8n must not hold up tasks and schedules.
 */
@Injectable()
export class N8nHandoversTrigger implements OnModuleInit {
  constructor(
    private readonly taskSchedulerLoop: TaskSchedulerLoop,
    private readonly receiveHandoversUseCase: ReceiveHandoversUseCase,
    private readonly answerStepRequestsUseCase: AnswerStepRequestsUseCase,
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
  }
}
