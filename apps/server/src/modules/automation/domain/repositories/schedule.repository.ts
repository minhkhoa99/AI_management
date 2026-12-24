import type { ScheduleRun } from '@aiteam/contracts';
import type { ScheduleDelivery } from '@aiteam/contracts';
import type { PlannedRun, Schedule } from '../entities/schedule';

export const SCHEDULE_REPOSITORY = Symbol('SCHEDULE_REPOSITORY');

export interface ScheduleRepository {
  insertSchedule(schedule: Schedule): void;
  updateSchedule(schedule: Schedule): void;
  /** Its runs go with it; the tasks they created stay. */
  deleteSchedule(scheduleId: string): void;
  findSchedule(scheduleId: string): Schedule | undefined;
  /** Oldest first. */
  listSchedules(): Schedule[];
  /** Due, not held back by a recent problem, and without an unfinished run. */
  listDueScheduleIds(nowIso: string): string[];
  /** A due run could not create its task: shown on the schedule, tried again later. */
  recordProblem(scheduleId: string, problem: string, retryAfterIso: string): void;
  /** `delivery` is copied: a later change of the schedule does not touch this run. */
  insertRun(input: {
    runId: string;
    scheduleId: string;
    taskId: string;
    plannedRun: PlannedRun;
    delivery: ScheduleDelivery | null;
  }): void;
  /** Trial runs and real runs never wait for each other. */
  hasUnfinishedRun(scheduleId: string, isTrial?: boolean): boolean;
  /** Newest first. */
  listRuns(scheduleId: string, limit: number): ScheduleRun[];
  /** Finished tasks that still have a worktree, except those of the newest `keptRuns` runs. */
  listTaskIdsToRelease(scheduleId: string, keptRuns: number): string[];
}
