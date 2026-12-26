import { z } from 'zod';
import { type AgentProvider, taskReviewPolicySchema } from './enumerations';
import { n8nFlowIdSchema } from './n8n';
import { N8N_STEP_LIMITS, suggestedN8nStepSchema } from './n8n-suggested-step';
import { entityIdSchema, memberEngineShape } from './organization';
import { createTaskRequestSchema } from './tasks';

// Work a flow on n8n hands to aiteam: a department does it, or an AI answers alone.

export const N8N_STEP_KINDS = ['department', 'answer'] as const;
export type N8nStepKind = (typeof N8N_STEP_KINDS)[number];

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

/**
 * Engines proven to have no tool at all when asked for none. The others can still read files, and
 * text from a flow (an email) could trick them into sending one back.
 */
const PROVIDERS_WITHOUT_TOOLS: readonly AgentProvider[] = ['claude_code', 'custom_api'];
export function canRunWithoutTools(provider: AgentProvider): boolean {
  return PROVIDERS_WITHOUT_TOOLS.includes(provider);
}

export const n8nStepRunnerSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('department'),
      /** Title and description are replaced by the step's name and instructions. */
      task: createTaskRequestSchema,
      /** Step whose agent writes the result; null: the last agent step that is not QC. */
      outputStepId: entityIdSchema.nullable().default(null),
    })
    .strict(),
  z.object({ kind: z.literal('answer'), ...memberEngineShape }).strict(),
]);
export type N8nStepRunner = z.infer<typeof n8nStepRunnerSchema>;

export const saveN8nStepRequestSchema = z
  .object({
    ...suggestedN8nStepSchema.shape,
    reviewPolicy: taskReviewPolicySchema,
    dailyLimit: z
      .number()
      .int()
      .min(1)
      .max(N8N_STEP_LIMITS.dailyMax)
      .default(N8N_STEP_LIMITS.dailyDefault),
    runner: n8nStepRunnerSchema,
  })
  .strict()
  .refine(
    ({ runner, reviewPolicy }) =>
      runner.kind !== 'answer' ||
      reviewPolicy === 'final_review' ||
      canRunWithoutTools(runner.provider),
    { message: 'Engine này đọc được file trên máy nên phải chờ bạn duyệt', path: ['reviewPolicy'] },
  );
export type SaveN8nStepRequest = z.infer<typeof saveN8nStepRequestSchema>;

export const n8nStepSchema = z.object({
  id: entityIdSchema,
  ...saveN8nStepRequestSchema.shape,
  /** Nodes to paste into the n8n editor. */
  clipboard: z.string(),
  /** Why the last piece of work could not start. */
  problem: z.string().nullable(),
});
export type N8nStep = z.infer<typeof n8nStepSchema>;
export const n8nStepListSchema = z.array(n8nStepSchema);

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

export const n8nStepRequestQuerySchema = z.union([
  /** Without a flow: everything of that server that is not returned or abandoned. */
  z.object({ connectionId: entityIdSchema, flowId: n8nFlowIdSchema.optional() }).strict(),
  z.object({ status: z.literal('waiting_approval') }).strict(),
]);
export type N8nStepRequestQuery = z.infer<typeof n8nStepRequestQuerySchema>;

export const decideN8nStepRequestSchema = z
  .object({
    /** redo: back to the AI with a note. skip: the flow gets ok = false. */
    decision: z.enum(['approve', 'redo', 'skip']),
    note: z.string().trim().max(2000).default(''),
  })
  .strict()
  .refine(({ decision, note }) => decision !== 'redo' || note !== '', {
    message: 'Nhập điều cần sửa',
    path: ['note'],
  });
export type DecideN8nStepRequest = z.infer<typeof decideN8nStepRequestSchema>;

/** Runs that already waited when the flow was allowed: aiteam works on them now. */
export const n8nFlowPermissionSchema = z.object({ waitingRunCount: z.number().int() });
export type N8nFlowPermission = z.infer<typeof n8nFlowPermissionSchema>;

export const toggleN8nFlowPermissionRequestSchema = z.object({ allowed: z.boolean() }).strict();
export type ToggleN8nFlowPermissionRequest = z.infer<typeof toggleN8nFlowPermissionRequestSchema>;
