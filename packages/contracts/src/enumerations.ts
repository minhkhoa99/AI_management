import { z } from 'zod';

// Single source of truth for every enumerated column. SQL CHECK constraints
// (apps/server/src/shared/database/migrations/002_constrain_enumerations.sql) must list exactly
// these values; enumerations.test.ts in the server inserts each one to catch drift.

/** How a department coordinates its agents. */
export const TEAM_MODES = ['orchestrator', 'claude_code_teams', 'codex_subagents'] as const;
export const teamModeSchema = z.enum(TEAM_MODES);
export type TeamMode = z.infer<typeof teamModeSchema>;

/** Which engine ("brain") an agent runs on. */
export const AGENT_PROVIDERS = ['claude_code', 'codex', 'antigravity', 'custom_api'] as const;
export const agentProviderSchema = z.enum(AGENT_PROVIDERS);
export type AgentProvider = z.infer<typeof agentProviderSchema>;

/** Built-in agent roles; the user may also type a role of their own (agentRoleSchema). */
export const AGENT_ROLES = [
  'manager',
  'pm',
  'dev',
  'qc',
  'designer',
  'writer',
  'analyst',
  'support',
  'automation',
  'marketer',
  'video_producer',
] as const;
export type BuiltInAgentRole = (typeof AGENT_ROLES)[number];
/** A key of AGENT_ROLES, or the name the user typed. Compare with isSameRole. */
export type AgentRole = string;

const BUILT_IN_ROLE_LABELS: Record<BuiltInAgentRole, string> = {
  // eslint-disable-next-line id-denylist -- role value from AGENT_ROLES, not a vague name
  manager: 'Manager',
  pm: 'PM',
  dev: 'Dev',
  qc: 'QC',
  designer: 'Designer',
  writer: 'Writer',
  analyst: 'Analyst',
  support: 'Support',
  automation: 'Automation',
  marketer: 'Marketing',
  video_producer: 'Video Producer',
};

export function isBuiltInRole(role: AgentRole): role is BuiltInAgentRole {
  return (AGENT_ROLES as readonly string[]).includes(role);
}

/** What people and prompts call the role. */
export function describeRole(role: AgentRole): string {
  return isBuiltInRole(role) ? BUILT_IN_ROLE_LABELS[role] : role;
}

const foldRole = (role: string) => role.toLocaleLowerCase('vi');

export function isSameRole(first: AgentRole, second: AgentRole): boolean {
  return foldRole(first) === foldRole(second);
}

export const AGENT_ROLE_MAX_LENGTH = 40;

/** Step owners that are not an agent, and what the UI calls them. */
const SPECIAL_STEP_OWNERS = ['user', 'department'];
const NOT_AGENT_ROLES = [...SPECIAL_STEP_OWNERS, 'bạn', 'người dùng', 'phòng khác'];

/** One spelling per role: a built-in key or label typed by hand becomes the key. */
function normaliseRole(text: string): string {
  const name = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const folded = foldRole(name);
  const known = AGENT_ROLES.find(
    (role) => role === folded || foldRole(BUILT_IN_ROLE_LABELS[role]) === folded,
  );
  return known ?? (SPECIAL_STEP_OWNERS.includes(folded) ? folded : name);
}

// Letters, digits and a few signs only: a role goes into prompts as it is.
const roleNameSchema = z
  .string()
  .overwrite(normaliseRole)
  .min(1, 'Nhập vai trò')
  .max(AGENT_ROLE_MAX_LENGTH, `Vai trò tối đa ${AGENT_ROLE_MAX_LENGTH} ký tự`)
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _&/+.-]*$/u,
    'Vai trò chỉ gồm chữ, số, khoảng trắng và _ & / + . -',
  );

export const agentRoleSchema = roleNameSchema.refine(
  (role) => !NOT_AGENT_ROLES.includes(foldRole(role)),
  'Tên này dành cho người phụ trách đặc biệt, hãy đặt tên vai khác',
);

/** What an agent may do in its workspace. */
export const ACCESS_LEVELS = ['read_only', 'edit_workspace'] as const;
export const accessLevelSchema = z.enum(ACCESS_LEVELS);
export type AccessLevel = z.infer<typeof accessLevelSchema>;

/** Wire format of a Custom API provider connection. */
export const API_FORMATS = ['openai', 'anthropic'] as const;
export const apiFormatSchema = z.enum(API_FORMATS);
export type ApiFormat = z.infer<typeof apiFormatSchema>;

/** Task priority stored as INTEGER: lower number = more urgent. */
export const TASK_PRIORITY = { high: 1, medium: 2, low: 3 } as const;
export const TASK_PRIORITIES = [
  TASK_PRIORITY.high,
  TASK_PRIORITY.medium,
  TASK_PRIORITY.low,
] as const;
export const taskPrioritySchema = z.literal(TASK_PRIORITIES);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

/** Task lifecycle: queued → running → waiting_* → succeeded | failed | cancelling → cancelled. */
export const TASK_STATUSES = [
  'queued',
  'running',
  'waiting_children',
  'waiting_approval',
  /** Stopped by the user; the scheduler leaves it alone until resumed. */
  'paused',
  'succeeded',
  'failed',
  'cancelling',
  'cancelled',
] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** Statuses a task never leaves on its own. */
export const FINISHED_TASK_STATUSES = [
  'succeeded',
  'failed',
  'cancelled',
] as const satisfies readonly TaskStatus[];

/** Condition a workflow step must meet before the task moves to the next step. */
export const STEP_GATES = [
  'auto',
  'tests_pass',
  'qc_pass',
  'lead_approval',
  'user_approval',
] as const;
export const stepGateSchema = z.enum(STEP_GATES);
export type StepGate = z.infer<typeof stepGateSchema>;

/** What happens when a step's gate is not met. */
export const STEP_FAILURE_ACTIONS = ['retry', 'return_to_step', 'stop'] as const;
export const stepFailureActionSchema = z.enum(STEP_FAILURE_ACTIONS);
export type StepFailureAction = z.infer<typeof stepFailureActionSchema>;

/** Allowed max_retries when on_fail = 'retry'. */
export const STEP_RETRY_LIMITS = { min: 1, max: 5 } as const;

/**
 * Who owns a workflow step: an agent role of the department (the platform picks an enabled
 * agent with that role), the user, or another department. A user-owned step is an approval step
 * (gate user_approval); a department step hands the task to that department (gate auto).
 */
export const stepOwnerSchema = roleNameSchema;
/** 'user', 'department' or an AgentRole. */
export type StepOwner = string;

/**
 * Approval requests: a workflow step's gate, work the agent paused for (sensitive action), or the
 * result of a whole scheduled task (final review).
 */
export const APPROVAL_KINDS = ['step_gate', 'sensitive_action', 'final_review'] as const;
export const approvalKindSchema = z.enum(APPROVAL_KINDS);
export type ApprovalKind = z.infer<typeof approvalKindSchema>;

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

/** Why a task changed hands. */
export const DELEGATION_REASONS = ['manual', 'automatic', 'workflow_step'] as const;
export const delegationReasonSchema = z.enum(DELEGATION_REASONS);
export type DelegationReason = z.infer<typeof delegationReasonSchema>;

/** Line comments on a checkpoint: written, sent to the agent with "Yêu cầu sửa", resolved. */
export const LINE_COMMENT_STATUSES = ['open', 'sent', 'resolved'] as const;
export const lineCommentStatusSchema = z.enum(LINE_COMMENT_STATUSES);
export type LineCommentStatus = z.infer<typeof lineCommentStatusSchema>;

/**
 * Where a department skill came from: written in the app, added from a built-in template, an
 * uploaded SKILL.md or .zip, or imported from a GitHub folder.
 */
export const SKILL_SOURCE_KINDS = ['written', 'template', 'markdown', 'zip', 'github'] as const;
export const skillSourceKindSchema = z.enum(SKILL_SOURCE_KINDS);
export type SkillSourceKind = z.infer<typeof skillSourceKindSchema>;

/** What the app could read about an engine's plan usage limits. */
export const ENGINE_QUOTA_STATES = [
  'ok',
  'not_installed',
  'not_signed_in',
  'unreadable',
  'not_applicable',
] as const;
export const engineQuotaStateSchema = z.enum(ENGINE_QUOTA_STATES);
export type EngineQuotaState = z.infer<typeof engineQuotaStateSchema>;

/** Kind of usage window a quota bucket measures. */
export const QUOTA_WINDOWS = ['five_hour', 'weekly', 'other'] as const;
export const quotaWindowSchema = z.enum(QUOTA_WINDOWS);
export type QuotaWindow = z.infer<typeof quotaWindowSchema>;

/** Where a lesson of the knowledge graph came from. */
export const KNOWLEDGE_LESSON_SOURCES = [
  'review_feedback',
  'qc_feedback',
  'user_review',
  'agent_failure',
  'agent_learning',
] as const;
export const knowledgeLessonSourceSchema = z.enum(KNOWLEDGE_LESSON_SOURCES);
export type KnowledgeLessonSource = z.infer<typeof knowledgeLessonSourceSchema>;

/**
 * How a scheduled task ends: the user reviews the result, or nobody is asked (sensitive work is
 * then declined, never approved). Tasks created by hand have no policy.
 */
export const TASK_REVIEW_POLICIES = ['final_review', 'unattended'] as const;
export const taskReviewPolicySchema = z.enum(TASK_REVIEW_POLICIES);
export type TaskReviewPolicy = z.infer<typeof taskReviewPolicySchema>;

/** Why a schedule created a task: on time, late (the app was off), or "Chạy ngay". */
export const SCHEDULE_RUN_TRIGGERS = ['scheduled', 'catch_up', 'manual'] as const;
export const scheduleRunTriggerSchema = z.enum(SCHEDULE_RUN_TRIGGERS);
export type ScheduleRunTrigger = z.infer<typeof scheduleRunTriggerSchema>;

export const DELIVERY_ACTION_KINDS = ['http', 'email', 'command', 'youtube'] as const;
export const deliveryActionKindSchema = z.enum(DELIVERY_ACTION_KINDS);
export type DeliveryActionKind = z.infer<typeof deliveryActionKindSchema>;

export const DELIVERY_FIELD_KINDS = ['text', 'file'] as const;
export const deliveryFieldKindSchema = z.enum(DELIVERY_FIELD_KINDS);

/**
 * draft: waits for the task to succeed. sending: written before the network is touched.
 * unknown: nobody can tell whether it arrived, only the user decides. trial: never sent.
 */
export const DELIVERY_STATUSES = [
  'draft',
  'pending',
  'sending',
  'sent',
  'unknown',
  'failed',
  'skipped',
  'trial',
] as const;
export const deliveryStatusSchema = z.enum(DELIVERY_STATUSES);
export type DeliveryStatus = z.infer<typeof deliveryStatusSchema>;
/** An item in one of these holds its duplicate key: an equal item is not sent. */
export const KEY_HOLDING_DELIVERY_STATUSES = ['pending', 'sending', 'sent', 'unknown'] as const;
