import { z } from 'zod';
import { suggestedN8nStepSchema } from './n8n-suggested-step';
import { entityIdSchema, memberEngineShape } from './organization';
import { apiBaseUrlSchema } from './providers';

// n8n flows: connections to the user's n8n servers, their flows, and flows drafted by AI.

/**
 * Address of an n8n server. Never 127.0.0.1: cookies ignore the port, so a browser opening n8n
 * there would send it aiteam's session cookie.
 */
export const n8nBaseUrlSchema = apiBaseUrlSchema.refine(
  (rawUrl) => !URL.canParse(rawUrl) || !['127.0.0.1', '[::1]'].includes(new URL(rawUrl).hostname),
  'Dùng http://localhost:<cổng> thay cho 127.0.0.1',
);

export const saveN8nConnectionRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Nhập tên kết nối').max(60),
    baseUrl: n8nBaseUrlSchema,
    /** Omitted when editing: keep the stored key. */
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .regex(/^[\x21-\x7e]+$/, 'API key có ký tự không hợp lệ')
      .optional(),
  })
  .strict();
export type SaveN8nConnectionRequest = z.infer<typeof saveN8nConnectionRequestSchema>;

export const n8nConnectionSchema = z.object({
  id: entityIdSchema,
  name: z.string(),
  baseUrl: z.string(),
  /** Last 4 characters of the key; the key itself never leaves the server. */
  keyHint: z.string().nullable(),
});
export type N8nConnection = z.infer<typeof n8nConnectionSchema>;
export const n8nConnectionListSchema = z.array(n8nConnectionSchema);

export const n8nConnectionCheckSchema = z.object({
  ok: z.boolean(),
  problem: z.string().nullable(),
});
export type N8nConnectionCheck = z.infer<typeof n8nConnectionCheckSchema>;

// ---- Flows ----------------------------------------------------------------------------------

export const n8nFlowIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Mã luồng không hợp lệ');

/** Never stored: read from n8n each time. `unknown`: a status this version does not know. */
export const N8N_RUN_STATUSES = [
  'success',
  'error',
  'running',
  'waiting',
  'canceled',
  'unknown',
] as const;
export const n8nRunStatusSchema = z.enum(N8N_RUN_STATUSES);
export type N8nRunStatus = z.infer<typeof n8nRunStatusSchema>;

export const n8nFlowSchema = z.object({
  id: n8nFlowIdSchema,
  name: z.string(),
  active: z.boolean(),
  /** Names of the steps, from the trigger on. */
  stepNames: z.array(z.string()),
  lastRun: z.object({ status: n8nRunStatusSchema, startedAt: z.string().nullable() }).nullable(),
  editorUrl: z.string(),
  /** The user lets it hand work to aiteam. */
  handover: z.boolean(),
});
export type N8nFlow = z.infer<typeof n8nFlowSchema>;

export const n8nFlowListSchema = z.object({
  flows: z.array(n8nFlowSchema),
  /** The server has more flows than were read. */
  truncated: z.boolean(),
  /** Why the latest runs could not be read; the flows are still listed. */
  runsProblem: z.string().nullable(),
});
export type N8nFlowList = z.infer<typeof n8nFlowListSchema>;

export const toggleN8nFlowRequestSchema = z.object({ active: z.boolean() }).strict();
export type ToggleN8nFlowRequest = z.infer<typeof toggleN8nFlowRequestSchema>;

// ---- Drafts by AI ---------------------------------------------------------------------------

export const N8N_DRAFT_LIMITS = { nodes: 30, links: 60, characters: 100_000 } as const;
export const N8N_GOAL_MAX_LENGTH = 4000;
export const N8N_FEEDBACK_MAX_LENGTH = 2000;

export const n8nDraftNodeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^<>]+$/, 'Tên bước không được chứa < hoặc >'),
  type: z.string().max(100),
  typeVersion: z.number(),
  parameters: z.record(z.string(), z.unknown()),
});
export type N8nDraftNode = z.infer<typeof n8nDraftNodeSchema>;

/** A draft's step done by aiteam; written to n8n as two nodes. */
export const AITEAM_STEP_TYPE = 'aiteam.step';
export const aiteamStepParametersSchema = z.object({
  /** A saved step, or a new one the user has to save before the flow can be created. */
  step: z.union([entityIdSchema, suggestedN8nStepSchema]),
  /** Expression of n8n for what is handed over. */
  input: z.string().trim().min(1).max(2000).default('={{ $json }}'),
});

export const n8nDraftLinkSchema = z.object({
  from: z.string(),
  output: z.number().int().min(0).max(9).default(0),
  to: z.string(),
  input: z.number().int().min(0).max(9).default(0),
});
export type N8nDraftLink = z.infer<typeof n8nDraftLinkSchema>;

/** aiteam's own short form of a flow: no ids, positions or credentials. */
export const n8nFlowDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    nodes: z.array(n8nDraftNodeSchema).min(1).max(N8N_DRAFT_LIMITS.nodes),
    links: z.array(n8nDraftLinkSchema).max(N8N_DRAFT_LIMITS.links),
  })
  .strict()
  .refine(
    (draft) => JSON.stringify(draft).length <= N8N_DRAFT_LIMITS.characters,
    'Bản nháp quá dài',
  );
export type N8nFlowDraft = z.infer<typeof n8nFlowDraftSchema>;

export const proposeN8nFlowRequestSchema = z
  .object({
    goal: z.string().trim().min(1, 'Nhập việc cần tự động hoá').max(N8N_GOAL_MAX_LENGTH),
    ...memberEngineShape,
    /** Change a draft instead of starting over. */
    revision: z
      .object({
        draft: n8nFlowDraftSchema,
        feedback: z.string().trim().min(1, 'Nhập điều cần sửa').max(N8N_FEEDBACK_MAX_LENGTH),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ProposeN8nFlowRequest = z.infer<typeof proposeN8nFlowRequestSchema>;

/** What the AI drafted; nothing exists on n8n until the user creates it. */
export const n8nFlowProposalSchema = z.object({
  draft: n8nFlowDraftSchema,
  /** Steps that run code, call any address or can be started from outside. */
  nodesToReview: z.array(z.string()),
  /** Steps of aiteam that do not exist yet. */
  newSteps: z.array(z.object({ nodeName: z.string(), step: suggestedN8nStepSchema })),
  /** Accounts the user still has to attach in n8n. */
  credentialsNeeded: z.array(z.object({ nodeName: z.string(), label: z.string() })),
});
export type N8nFlowProposal = z.infer<typeof n8nFlowProposalSchema>;

export const createN8nFlowRequestSchema = z.object({ draft: n8nFlowDraftSchema }).strict();
export type CreateN8nFlowRequest = z.infer<typeof createN8nFlowRequestSchema>;

export const createdN8nFlowSchema = z.object({ id: n8nFlowIdSchema, editorUrl: z.string() });
export type CreatedN8nFlow = z.infer<typeof createdN8nFlowSchema>;
