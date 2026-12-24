import { z } from 'zod';
import { scheduleDeliverySchema } from './delivery';
import {
  deliveryStatusSchema,
  scheduleRunTriggerSchema,
  taskReviewPolicySchema,
  taskStatusSchema,
} from './enumerations';
import { entityIdSchema } from './organization';
import { createTaskRequestSchema } from './tasks';

// Schedules that create tasks by themselves (automation, part 1).

export const SCHEDULE_EVERY_HOURS_LIMITS = { min: 1, max: 24 } as const;
/** Runs listed with each schedule, newest first. */
export const SCHEDULE_LISTED_RUNS = 10;

/** Wall-clock time of the machine, "08:30". */
const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Nhập giờ dạng HH:mm');

export const scheduleTimingSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('every_hours'),
      everyHours: z
        .number()
        .int()
        .min(SCHEDULE_EVERY_HOURS_LIMITS.min)
        .max(SCHEDULE_EVERY_HOURS_LIMITS.max),
      startTime: timeOfDaySchema,
    })
    .strict(),
  z.object({ kind: z.literal('daily'), time: timeOfDaySchema }).strict(),
  z
    .object({
      kind: z.literal('weekly'),
      /** 0 = Sunday … 6 = Saturday, as Date.getDay(). */
      weekdays: z
        .array(z.number().int().min(0).max(6))
        .min(1, 'Chọn ít nhất một ngày trong tuần')
        .max(7)
        .refine((days) => new Set(days).size === days.length, 'Ngày trong tuần bị lặp'),
      time: timeOfDaySchema,
    })
    .strict(),
]);
export type ScheduleTiming = z.infer<typeof scheduleTimingSchema>;

export const saveScheduleRequestSchema = z
  .object({
    timing: scheduleTimingSchema,
    reviewPolicy: taskReviewPolicySchema,
    /** Step a rejected result goes back to; null: the last agent step that is not QC. */
    outputStepId: entityIdSchema.nullable().default(null),
    /** What to send when the task succeeds; null: nothing. */
    delivery: scheduleDeliverySchema.nullable().default(null),
    /** Every run creates a task with exactly these fields. */
    task: createTaskRequestSchema,
  })
  .strict();
export type SaveScheduleRequest = z.infer<typeof saveScheduleRequestSchema>;

export const toggleScheduleRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type ToggleScheduleRequest = z.infer<typeof toggleScheduleRequestSchema>;

export const scheduleRunSchema = z.object({
  id: entityIdSchema,
  trigger: scheduleRunTriggerSchema,
  /** "Chạy thử": the agent works for real, nothing is ever sent. */
  isTrial: z.boolean(),
  /** Items of the run per status; empty when it sends nothing. */
  deliveryCounts: z.partialRecord(deliveryStatusSchema, z.number().int()),
  dueAt: z.string(),
  createdAt: z.string(),
  /** null: the task was deleted. */
  task: z
    .object({
      id: entityIdSchema,
      code: z.string(),
      status: taskStatusSchema,
      assigneeAgentId: entityIdSchema.nullable(),
    })
    .nullable(),
});
export type ScheduleRun = z.infer<typeof scheduleRunSchema>;

export const scheduleSchema = z.object({
  id: entityIdSchema,
  enabled: z.boolean(),
  timing: scheduleTimingSchema,
  reviewPolicy: taskReviewPolicySchema,
  outputStepId: entityIdSchema.nullable(),
  delivery: scheduleDeliverySchema.nullable(),
  task: createTaskRequestSchema,
  /** null while the schedule is off. In the past: due, waiting for the previous run. */
  nextDueAt: z.string().nullable(),
  /** Why the last due run could not create its task. */
  problem: z.string().nullable(),
  /** A run whose task is not finished yet (another run waits for it). */
  hasUnfinishedRun: z.boolean(),
  runs: z.array(scheduleRunSchema),
});
export type Schedule = z.infer<typeof scheduleSchema>;
export const scheduleListSchema = z.array(scheduleSchema);
