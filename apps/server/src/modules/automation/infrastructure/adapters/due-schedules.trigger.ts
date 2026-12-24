import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TaskSchedulerLoop } from '../../../orchestration/infrastructure/adapters/task-scheduler.loop';
import { CreateDueTasksUseCase } from '../../application/use-cases/create-due-tasks.use-case';

/** Joins the task scheduler's loop, which starts only after the startup recovery. */
@Injectable()
export class DueSchedulesTrigger implements OnModuleInit {
  constructor(
    private readonly taskSchedulerLoop: TaskSchedulerLoop,
    private readonly createDueTasksUseCase: CreateDueTasksUseCase,
  ) {}

  onModuleInit(): void {
    this.taskSchedulerLoop.addPassPreparation(() => this.createDueTasksUseCase.createDueTasks());
  }
}
