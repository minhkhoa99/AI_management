import { z } from 'zod';
import { entityIdSchema } from './organization';

// One piece of work a flow handed over. Apart from n8n-steps.ts: the bell loads this on every page.

export const n8nFlowIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Mã luồng không hợp lệ');

/**
 * received: waits for its turn. returning: the outcome is written down, n8n does not have it yet.
 * abandoned: the run on n8n no longer waits for it.
 */
export const N8N_REQUEST_STATUSES = [
  'received',
  'working',
  'waiting_approval',
  'returning',
  'returned',
  'abandoned',
] as const;
export const n8nRequestStatusSchema = z.enum(N8N_REQUEST_STATUSES);
export type N8nRequestStatus = z.infer<typeof n8nRequestStatusSchema>;

/** Requests listed with each flow, newest first. */
export const N8N_LISTED_REQUESTS = 10;

export const n8nStepResultSchema = z.object({
  text: z.string(),
  // eslint-disable-next-line id-denylist -- field name the flows on n8n read
  data: z.record(z.string(), z.unknown()).nullable(),
});
export type N8nStepResult = z.infer<typeof n8nStepResultSchema>;

export const n8nStepRequestSchema = z.object({
  id: entityIdSchema,
  connectionId: entityIdSchema,
  flowId: n8nFlowIdSchema,
  executionId: z.string(),
  /** null: the step was deleted. */
  stepId: entityIdSchema.nullable(),
  stepName: z.string(),
  status: n8nRequestStatusSchema,
  /** What the flow handed over, as text. */
  input: z.string(),
  result: n8nStepResultSchema.nullable(),
  /** Why it failed, waits or was abandoned. */
  problem: z.string().nullable(),
  task: z.object({ id: entityIdSchema, code: z.string() }).nullable(),
  createdAt: z.string(),
});
export type N8nStepRequest = z.infer<typeof n8nStepRequestSchema>;
export const n8nStepRequestListSchema = z.array(n8nStepRequestSchema);
