import { Inject, Injectable } from '@nestjs/common';
import type { Schedule as ScheduleDto } from '@aiteam/contracts';
import { ConflictError } from '../../../../shared/errors/app-error';
import { OldTaskWorkspaces } from '../../../orchestration/application/use-cases/old-task-workspaces';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';
import { requireSchedule } from './schedule-lookup';
import { SchedulePresenter } from './schedule-presenter';
import { ScheduleRunLauncher } from './schedule-run-launcher';

/** "Chạy ngay": an extra run (also of a schedule that is off); the next due time stays. */
@Injectable()
export class RunScheduleNowUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    private readonly runLauncher: ScheduleRunLauncher,
    private readonly presenter: SchedulePresenter,
    private readonly oldTaskWorkspaces: OldTaskWorkspaces,
  ) {}

  runScheduleNow(scheduleId: string): Promise<ScheduleDto> {
    return this.startExtraRun(scheduleId, false);
  }

  /** "Chạy thử": the agent does its whole part, the items are only shown. */
  runScheduleTrial(scheduleId: string): Promise<ScheduleDto> {
    if (requireSchedule(this.scheduleRepository, scheduleId).toState().delivery === null) {
      throw new ConflictError('Lịch này không gửi gì nên không có gì để chạy thử.', {
        code: 'SCHEDULE_HAS_NO_DELIVERY',
      });
    }
    return this.startExtraRun(scheduleId, true);
  }

  private async startExtraRun(scheduleId: string, isTrial: boolean): Promise<ScheduleDto> {
    const now = new Date();
    await this.runLauncher.launchScheduleRun(
      requireSchedule(this.scheduleRepository, scheduleId),
      { trigger: 'manual', dueAt: now.toISOString(), isTrial },
      now,
    );
    // Slow (git) and never rejects: the answer does not wait for it.
    void this.oldTaskWorkspaces.releaseOldWorkspaces((keptTasks) =>
      this.scheduleRepository.listTaskIdsToRelease(scheduleId, keptTasks),
    );
    return this.presenter.presentSchedule(requireSchedule(this.scheduleRepository, scheduleId));
  }
}
