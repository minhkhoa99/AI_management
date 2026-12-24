import type { ScheduleTiming } from '@aiteam/contracts';

const HOUR_MS = 3_600_000;
const DAYS_PER_WEEK = 7;

/** The machine's local `time` ("HH:mm"), `dayOffset` days from the day of `reference`. */
function atLocalTime(reference: Date, dayOffset: number, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate() + dayOffset,
    hours,
    minutes,
  );
}

/** Start of the "every N hours" grid: the first start time after `now`. Unused by other kinds. */
export function computeAnchor(timing: ScheduleTiming, now: Date): Date {
  if (timing.kind !== 'every_hours') return now;
  const today = atLocalTime(now, 0, timing.startTime);
  return today > now ? today : atLocalTime(now, 1, timing.startTime);
}

/** First occurrence strictly after `after`. */
export function computeNextDue(timing: ScheduleTiming, anchor: Date, after: Date): Date {
  if (timing.kind === 'every_hours') {
    const interval = timing.everyHours * HOUR_MS;
    const steps = Math.floor((after.getTime() - anchor.getTime()) / interval) + 1;
    return new Date(anchor.getTime() + Math.max(0, steps) * interval);
  }
  for (let dayOffset = 0; ; dayOffset += 1) {
    const candidate = atLocalTime(after, dayOffset, timing.time);
    if (candidate > after && fallsOnChosenDay(timing, candidate)) return candidate;
    assertWithinOneWeek(dayOffset);
  }
}

/** Last occurrence at or before `now`; call it only when one is due. */
export function computeLatestDue(timing: ScheduleTiming, anchor: Date, now: Date): Date {
  if (timing.kind === 'every_hours') {
    const interval = timing.everyHours * HOUR_MS;
    const steps = Math.floor((now.getTime() - anchor.getTime()) / interval);
    return new Date(anchor.getTime() + Math.max(0, steps) * interval);
  }
  for (let daysBack = 0; ; daysBack += 1) {
    const candidate = atLocalTime(now, -daysBack, timing.time);
    if (candidate <= now && fallsOnChosenDay(timing, candidate)) return candidate;
    assertWithinOneWeek(daysBack);
  }
}

function fallsOnChosenDay(
  timing: Exclude<ScheduleTiming, { kind: 'every_hours' }>,
  candidate: Date,
): boolean {
  return timing.kind === 'daily' || timing.weekdays.includes(candidate.getDay());
}

/** Every valid timing occurs within a week; anything else would search forever. */
function assertWithinOneWeek(days: number): void {
  if (days > DAYS_PER_WEEK) throw new Error('schedule timing has no occurrence within a week');
}
