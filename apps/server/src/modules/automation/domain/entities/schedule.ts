import type {
  CreateTaskRequest,
  ScheduleDelivery,
  ScheduleRunTrigger,
  ScheduleTiming,
  TaskReviewPolicy,
} from '@aiteam/contracts';
import { computeAnchor, computeLatestDue, computeNextDue } from '../schedule-timing';

/** A run starting later than this after its due time is shown as "Chạy bù". */
export const CATCH_UP_THRESHOLD_MS = 5 * 60_000;

export interface ScheduleConfiguration {
  timing: ScheduleTiming;
  reviewPolicy: TaskReviewPolicy;
  outputStepId: string | null;
  delivery: ScheduleDelivery | null;
  template: CreateTaskRequest;
}

export interface ScheduleState extends ScheduleConfiguration {
  id: string;
  enabled: boolean;
  /** Start of the "every N hours" grid (ISO, UTC). */
  anchorAt: string;
  /** ISO, UTC; null while off. Stays in the past while the previous run is unfinished. */
  nextDueAt: string | null;
  problem: string | null;
}

export interface PlannedRun {
  trigger: ScheduleRunTrigger;
  dueAt: string;
  /** "Chạy thử": beside the real runs, nothing is sent. */
  isTrial: boolean;
}

/** Creates the same task again and again at chosen times. Missed times are caught up once. */
export class Schedule {
  private constructor(private state: ScheduleState) {}

  static createNew(id: string, configuration: ScheduleConfiguration, now: Date): Schedule {
    const schedule = new Schedule({
      ...configuration,
      id,
      enabled: true,
      anchorAt: now.toISOString(),
      nextDueAt: null,
      problem: null,
    });
    schedule.restartTiming(now);
    return schedule;
  }

  static restore(state: ScheduleState): Schedule {
    return new Schedule({ ...state });
  }

  /** New times count from now; with the same times a run that is already due stays due. */
  changeConfiguration(configuration: ScheduleConfiguration, now: Date): void {
    const timingChanges =
      JSON.stringify(configuration.timing) !== JSON.stringify(this.state.timing);
    this.state = { ...this.state, ...configuration, problem: null };
    if (timingChanges) this.restartTiming(now);
  }

  /** Nothing that was missed while the schedule was off is caught up. */
  turnOn(now: Date): void {
    if (this.state.enabled) return;
    this.state.enabled = true;
    this.planNextDue(now);
  }

  turnOff(): void {
    this.state.enabled = false;
    this.state.nextDueAt = null;
    this.state.problem = null;
  }

  /** The one run that is due now (the latest of the missed times), or null. */
  planDueRun(now: Date): PlannedRun | null {
    const { nextDueAt, timing, anchorAt } = this.state;
    if (nextDueAt === null || new Date(nextDueAt) > now) return null;
    const latest = computeLatestDue(timing, new Date(anchorAt), now).toISOString();
    // Only after the machine's time zone changed can the latest time be before the stored one.
    const dueAt = latest > nextDueAt ? latest : nextDueAt;
    const isLate = now.getTime() - Date.parse(dueAt) > CATCH_UP_THRESHOLD_MS;
    return { trigger: isLate ? 'catch_up' : 'scheduled', dueAt, isTrial: false };
  }

  completeDueRun(now: Date): void {
    this.state.problem = null;
    this.planNextDue(now);
  }

  toState(): ScheduleState {
    return { ...this.state };
  }

  private restartTiming(now: Date): void {
    this.state.anchorAt = computeAnchor(this.state.timing, now).toISOString();
    this.planNextDue(now);
  }

  private planNextDue(now: Date): void {
    this.state.nextDueAt = this.state.enabled
      ? computeNextDue(this.state.timing, new Date(this.state.anchorAt), now).toISOString()
      : null;
  }
}
