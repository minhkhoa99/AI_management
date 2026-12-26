import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { OldTaskWorkspaces } from '../../../orchestration/application/use-cases/old-task-workspaces';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';
import {
  SCHEDULE_CHANGED,
  SCHEDULE_RUN_UNFINISHED,
  ScheduleRunLauncher,
} from './schedule-run-launcher';

const PROBLEM_RETRY_DELAY_MS = 60_000;

/** Called before every scheduling pass: creates the task of each schedule that is due. */
@Injectable()
export class CreateDueTasksUseCase {
  private passInProgress = false;

  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly runLauncher: ScheduleRunLauncher,
    private readonly oldTaskWorkspaces: OldTaskWorkspaces,
  ) {}

  /** A schedule that cannot run never holds the others back. */
  async createDueTasks(): Promise<void> {
    if (this.passInProgress) return;
    this.passInProgress = true;
    try {
      for (const scheduleId of this.scheduleRepository.listDueScheduleIds(
        new Date().toISOString(),
      )) {
        if (await this.createDueTask(scheduleId)) {
          await this.oldTaskWorkspaces.releaseOldWorkspaces((keptTasks) =>
            this.scheduleRepository.listTaskIdsToRelease(scheduleId, keptTasks),
          );
        }
      }
    } finally {
      this.passInProgress = false;
    }
  }

  private async createDueTask(scheduleId: string): Promise<boolean> {
    const now = new Date();
    try {
      const schedule = this.scheduleRepository.findSchedule(scheduleId);
      const plannedRun = schedule?.planDueRun(now) ?? null;
      if (schedule === undefined || plannedRun === null) return false;
      await this.runLauncher.launchScheduleRun(schedule, plannedRun, now);
      this.logger.info(
        { scheduleId, trigger: plannedRun.trigger, dueAt: plannedRun.dueAt },
        'schedule ran',
      );
      return true;
    } catch (error) {
      const code = error instanceof AppError ? error.code : null;
      // Changed or started by the user at the same moment: the next pass decides again.
      if (code === SCHEDULE_CHANGED || code === SCHEDULE_RUN_UNFINISHED) return false;
      this.logger.warn({ err: error, scheduleId }, 'schedule could not create its task');
      this.scheduleRepository.recordProblem(
        scheduleId,
        error instanceof AppError ? error.message : 'Lỗi không xác định khi tạo task (xem log).',
        new Date(now.getTime() + PROBLEM_RETRY_DELAY_MS).toISOString(),
      );
      return false;
    }
  }
}
