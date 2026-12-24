import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TaskSchedulerLoop } from '../../../orchestration/infrastructure/adapters/task-scheduler.loop';
import { CreateDueTasksUseCase } from '../../application/use-cases/create-due-tasks.use-case';
import { SendDeliveriesUseCase } from '../../application/use-cases/send-deliveries.use-case';
import { SettleDeliveriesUseCase } from '../../application/use-cases/settle-deliveries.use-case';

/** Creates due tasks and sends finished results. Joins the task scheduler's loop, which starts only after the startup recovery. */
@Injectable()
export class DueSchedulesTrigger implements OnModuleInit {
  constructor(
    private readonly taskSchedulerLoop: TaskSchedulerLoop,
    private readonly createDueTasksUseCase: CreateDueTasksUseCase,
    private readonly settleDeliveriesUseCase: SettleDeliveriesUseCase,
    private readonly sendDeliveriesUseCase: SendDeliveriesUseCase,
  ) {}

  onModuleInit(): void {
    // Two steps: a problem with one never stops the other.
    this.taskSchedulerLoop.addPassPreparation(() => {
      this.settleDeliveriesUseCase.settleFinishedRuns();
      this.sendDeliveriesUseCase.startSending();
      return Promise.resolve();
    });
    this.taskSchedulerLoop.addPassPreparation(() => this.createDueTasksUseCase.createDueTasks());
  }
}
