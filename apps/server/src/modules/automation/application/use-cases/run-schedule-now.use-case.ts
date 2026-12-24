import { Inject, Injectable } from '@nestjs/common';
import type { Schedule as ScheduleDto } from '@aiteam/contracts';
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
  ) {}

  async runScheduleNow(scheduleId: string): Promise<ScheduleDto> {
    const now = new Date();
    await this.runLauncher.launchScheduleRun(
      requireSchedule(this.scheduleRepository, scheduleId),
      { trigger: 'manual', dueAt: now.toISOString() },
      now,
    );
    return this.presenter.presentSchedule(requireSchedule(this.scheduleRepository, scheduleId));
  }
}
