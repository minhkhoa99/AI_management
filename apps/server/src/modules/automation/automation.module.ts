import { Module } from '@nestjs/common';
import { DepartmentsModule } from '../departments/departments.module';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { CreateDueTasksUseCase } from './application/use-cases/create-due-tasks.use-case';
import {
  CreateScheduleUseCase,
  DeleteScheduleUseCase,
  ListSchedulesUseCase,
  ToggleScheduleUseCase,
  UpdateScheduleUseCase,
} from './application/use-cases/manage-schedule.use-cases';
import { OldRunWorkspaces } from './application/use-cases/old-run-workspaces';
import { RunScheduleNowUseCase } from './application/use-cases/run-schedule-now.use-case';
import { ScheduleConfigurationPolicy } from './application/use-cases/schedule-configuration-policy';
import { SchedulePresenter } from './application/use-cases/schedule-presenter';
import { ScheduleRunLauncher } from './application/use-cases/schedule-run-launcher';
import { SCHEDULE_REPOSITORY } from './domain/repositories/schedule.repository';
import { DueSchedulesTrigger } from './infrastructure/adapters/due-schedules.trigger';
import { SqliteScheduleRepository } from './infrastructure/persistence/sqlite-schedule.repository';
import { SchedulesController } from './presentation/controllers/schedules.controller';

/** Schedules that create tasks by themselves. */
@Module({
  imports: [DepartmentsModule, OrchestrationModule],
  controllers: [SchedulesController],
  providers: [
    { provide: SCHEDULE_REPOSITORY, useClass: SqliteScheduleRepository },
    SchedulePresenter,
    ScheduleConfigurationPolicy,
    ScheduleRunLauncher,
    ListSchedulesUseCase,
    CreateScheduleUseCase,
    UpdateScheduleUseCase,
    ToggleScheduleUseCase,
    DeleteScheduleUseCase,
    OldRunWorkspaces,
    RunScheduleNowUseCase,
    CreateDueTasksUseCase,
    DueSchedulesTrigger,
  ],
})
export class AutomationModule {}
