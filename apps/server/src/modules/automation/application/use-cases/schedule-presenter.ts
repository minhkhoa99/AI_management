import { Inject, Injectable } from '@nestjs/common';
import { type Schedule as ScheduleDto, SCHEDULE_LISTED_RUNS } from '@aiteam/contracts';
import type { Schedule } from '../../domain/entities/schedule';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';

/** A schedule with its latest runs, as the automation screen shows it. */
@Injectable()
export class SchedulePresenter {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
  ) {}

  presentSchedule(schedule: Schedule): ScheduleDto {
    const state = schedule.toState();
    return {
      id: state.id,
      enabled: state.enabled,
      timing: state.timing,
      reviewPolicy: state.reviewPolicy,
      outputStepId: state.outputStepId,
      delivery: state.delivery,
      task: state.template,
      nextDueAt: state.nextDueAt,
      problem: state.problem,
      hasUnfinishedRun: this.scheduleRepository.hasUnfinishedRun(state.id),
      runs: this.scheduleRepository.listRuns(state.id, SCHEDULE_LISTED_RUNS),
    };
  }
}
