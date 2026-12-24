import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScheduleTiming } from '@aiteam/contracts';
import { computeAnchor, computeLatestDue, computeNextDue } from './schedule-timing';

const daily: ScheduleTiming = { kind: 'daily', time: '08:00' };
const local = (text: string) => new Date(text);
const nextDue = (timing: ScheduleTiming, after: Date) =>
  computeNextDue(timing, computeAnchor(timing, after), after);

describe('schedule timing', () => {
  const originalTimeZone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'America/New_York';
  });
  afterEach(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });

  it('runs daily at the next occurrence, strictly after the given moment', () => {
    expect(nextDue(daily, local('2026-12-24T07:59:00'))).toEqual(local('2026-12-24T08:00:00'));
    expect(nextDue(daily, local('2026-12-24T08:00:00'))).toEqual(local('2026-12-25T08:00:00'));
    expect(nextDue(daily, local('2026-12-31T23:59:59'))).toEqual(local('2027-01-01T08:00:00'));
  });

  it('runs weekly only on the chosen days', () => {
    // 2026-12-24 is a Thursday.
    const timing: ScheduleTiming = { kind: 'weekly', weekdays: [1, 4], time: '08:00' };
    expect(nextDue(timing, local('2026-12-24T07:00:00'))).toEqual(local('2026-12-24T08:00:00'));
    expect(nextDue(timing, local('2026-12-24T09:00:00'))).toEqual(local('2026-12-28T08:00:00'));
    const onceAWeek: ScheduleTiming = { kind: 'weekly', weekdays: [4], time: '08:00' };
    expect(nextDue(onceAWeek, local('2026-12-24T08:00:00'))).toEqual(local('2026-12-31T08:00:00'));
  });

  it('keeps the grid of "every N hours" across days', () => {
    const timing: ScheduleTiming = { kind: 'every_hours', everyHours: 5, startTime: '08:00' };
    const anchor = computeAnchor(timing, local('2026-12-24T07:00:00'));
    expect(anchor).toEqual(local('2026-12-24T08:00:00'));
    expect(computeNextDue(timing, anchor, local('2026-12-24T07:00:00'))).toEqual(anchor);
    expect(computeNextDue(timing, anchor, anchor)).toEqual(local('2026-12-24T13:00:00'));
    expect(computeNextDue(timing, anchor, local('2026-12-24T23:30:00'))).toEqual(
      local('2026-12-25T04:00:00'),
    );
  });

  it('finds the latest of several missed occurrences', () => {
    const now = local('2026-12-27T09:30:00');
    expect(computeLatestDue(daily, local('2026-12-24T08:00:00'), now)).toEqual(
      local('2026-12-27T08:00:00'),
    );
    const hourly: ScheduleTiming = { kind: 'every_hours', everyHours: 5, startTime: '08:00' };
    expect(
      computeLatestDue(hourly, local('2026-12-24T08:00:00'), local('2026-12-24T19:00:00')),
    ).toEqual(local('2026-12-24T18:00:00'));
    expect(
      computeLatestDue(
        { kind: 'weekly', weekdays: [4], time: '08:00' },
        local('2026-12-24T08:00:00'),
        local('2026-12-30T09:00:00'),
      ),
    ).toEqual(local('2026-12-24T08:00:00'));
  });

  it('stays at the same wall-clock time when the clocks change', () => {
    // US daylight saving starts on 2027-03-14 and ends on 2027-11-07.
    expect(nextDue(daily, local('2027-03-13T09:00:00')).toISOString()).toBe(
      '2027-03-14T12:00:00.000Z',
    );
    expect(nextDue(daily, local('2027-11-06T09:00:00')).toISOString()).toBe(
      '2027-11-07T13:00:00.000Z',
    );
  });
});
