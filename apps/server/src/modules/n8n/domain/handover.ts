import { N8N_STEP_LIMITS } from '@aiteam/contracts';
import { z } from 'zod';

/** A run on n8n that stopped at a Wait node. */
export interface WaitingRun {
  runId: string;
  flowId: string;
  waitNode: string;
  /** How many times the run passed this node before: rounds of a loop. */
  waitRound: number;
  /** What came into the Wait node. */
  items: unknown[];
}

export type HandoverProblem =
  | 'STEP_ITEM_COUNT'
  | 'STEP_VERSION_UNKNOWN'
  | 'STEP_INPUT_TOO_LARGE'
  | 'RUN_UNREADABLE'
  | 'RESUME_URL_MISMATCH';

export type Handover =
  /** A Wait node of the user's own. */
  | { kind: 'foreign' }
  | { kind: 'valid'; stepId: string; input: string; resumeUrl: string }
  /** `resumeUrl` null: the flow cannot be answered. */
  | { kind: 'invalid'; code: HandoverProblem; message: string; resumeUrl: string | null };

const handoverItemSchema = z.object({
  aiteam: z.looseObject({}),
  input: z.unknown().optional(),
  resumeUrl: z.unknown().optional(),
});
const stepReferenceSchema = z.object({
  version: z.literal(1),
  stepId: z.string().min(1).max(100),
});

/**
 * Reads the work in front of a Wait node. Everything here may come from a stranger (an email the
 * flow read), so only the step and the input are taken from it.
 */
export function readHandover(waitingRun: WaitingRun, baseUrl: string): Handover {
  const items = waitingRun.items.flatMap((item) => handoverItemSchema.safeParse(item).data ?? []);
  const [item] = items;
  if (item === undefined) return { kind: 'foreign' };
  const resumeUrl = readResumeUrl(item.resumeUrl, waitingRun.runId, baseUrl);
  const refuse = (code: HandoverProblem, message: string): Handover => ({
    kind: 'invalid',
    code,
    message,
    resumeUrl,
  });
  if (resumeUrl === null) {
    return refuse(
      'RESUME_URL_MISMATCH',
      `Địa chỉ trả kết quả không thuộc ${baseUrl}. Đặt biến WEBHOOK_URL của n8n đúng địa chỉ này rồi chạy lại luồng.`,
    );
  }
  if (waitingRun.items.length !== 1) {
    return refuse(
      'STEP_ITEM_COUNT',
      `Mỗi lần chỉ giao một mục, luồng đưa vào ${waitingRun.items.length} mục. Thêm node Aggregate để gộp, hoặc Loop để giao từng mục.`,
    );
  }
  const step = stepReferenceSchema.safeParse(item.aiteam);
  if (!step.success) {
    return refuse(
      'STEP_VERSION_UNKNOWN',
      'Không đọc được bước giao việc. Sao chép lại bước từ aiteam rồi dán đè vào luồng.',
    );
  }
  const input = describeInput(item.input);
  if (Buffer.byteLength(input) > N8N_STEP_LIMITS.inputBytes) {
    return refuse(
      'STEP_INPUT_TOO_LARGE',
      `Dữ liệu giao quá ${N8N_STEP_LIMITS.inputBytes / 1024} KB. Rút gọn trước bước này.`,
    );
  }
  return { kind: 'valid', stepId: step.data.stepId, input, resumeUrl };
}

function describeInput(input: unknown): string {
  if (input === undefined || input === null) return '';
  return typeof input === 'string' ? input : JSON.stringify(input, null, 2);
}

/** Only this server's address for resuming this very run; it is also where the result goes. */
function readResumeUrl(rawUrl: unknown, runId: string, baseUrl: string): string | null {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) return null;
  const url = new URL(rawUrl);
  const base = new URL(baseUrl);
  if (url.origin !== base.origin || url.username !== '' || url.password !== '') return null;
  const waitingPath = `${base.pathname.replace(/\/+$/, '')}/webhook-waiting/${encodeURIComponent(runId)}`;
  return url.pathname === waitingPath || url.pathname.startsWith(`${waitingPath}/`)
    ? url.href
    : null;
}
