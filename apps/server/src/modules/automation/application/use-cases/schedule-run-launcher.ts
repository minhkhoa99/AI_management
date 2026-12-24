import { Inject, Injectable } from '@nestjs/common';
import { ConflictError } from '../../../../shared/errors/app-error';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import { CreateTaskUseCase } from '../../../orchestration/application/use-cases/create-task.use-case';
import type { PlannedRun, Schedule } from '../../domain/entities/schedule';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';
import { requireSchedule } from './schedule-lookup';

/** The schedule was edited, turned off or ran while its task was being prepared. */
export const SCHEDULE_CHANGED = 'SCHEDULE_CHANGED';
export const SCHEDULE_RUN_UNFINISHED = 'SCHEDULE_RUN_UNFINISHED';

/** Creates the task of one run; the task, the run and the next due time are saved together. */
@Injectable()
export class ScheduleRunLauncher {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    private readonly createTaskUseCase: CreateTaskUseCase,
  ) {}

  async launchScheduleRun(schedule: Schedule, plannedRun: PlannedRun, now: Date): Promise<void> {
    const planned = schedule.toState();
    await this.createTaskUseCase.createTask(planned.template, {
      // Nobody is asked anything on a trial, whatever the schedule says.
      reviewPolicy: plannedRun.isTrial ? 'unattended' : planned.reviewPolicy,
      outputStepId: planned.outputStepId,
      isTrial: plannedRun.isTrial,
      recordTaskInTransaction: (taskId) => {
        // Preparing the task waited for the file system: look again before committing to it.
        const current = requireSchedule(this.scheduleRepository, planned.id);
        if (JSON.stringify(current.toState()) !== JSON.stringify(planned)) {
          throw new ConflictError('Lịch vừa thay đổi. Thử lại.', { code: SCHEDULE_CHANGED });
        }
        if (this.scheduleRepository.hasUnfinishedRun(planned.id, plannedRun.isTrial)) {
          throw new ConflictError('Lần chạy trước của lịch chưa xong.', {
            code: SCHEDULE_RUN_UNFINISHED,
          });
        }
        this.scheduleRepository.insertRun({
          runId: this.idGenerator.generateId(),
          scheduleId: planned.id,
          taskId,
          plannedRun,
          delivery: planned.delivery,
        });
        if (plannedRun.trigger !== 'manual') {
          current.completeDueRun(now);
          this.scheduleRepository.updateSchedule(current);
        }
      },
    });
  }
}
