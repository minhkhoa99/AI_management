import { Injectable } from '@nestjs/common';
import { n8nFlowIdSchema, n8nRunStatusSchema } from '@aiteam/contracts';
import { z } from 'zod';
import {
  type AppError,
  EngineUnavailableError,
  ValidationError,
} from '../../../../shared/errors/app-error';
import type {
  N8nCredentials,
  N8nFlowSummary,
  N8nGateway,
  N8nLatestRun,
  StoppedRun,
} from '../../application/ports/n8n-gateway.port';
import type { WaitingRun } from '../../domain/handover';
import { listStepNames, type N8nFlowDefinition } from '../../domain/n8n-flow';

const REQUEST_TIMEOUT_MS = 15_000;
const ANSWER_LIMIT_BYTES = 5 * 1024 * 1024;
const PAGE_SIZE = 100;
const PAGE_LIMIT = 5;
const REASON_MAX_LENGTH = 1000;

/** Failed before the request was sent: nothing can have been created. */
const NOT_CONNECTED_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// Goes into paths; n8n sends a string, older versions a number.
const runIdSchema = z.coerce.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const flowPageSchema = z.object({
  // eslint-disable-next-line id-denylist -- field name of the n8n API
  data: z.array(
    z.object({
      id: n8nFlowIdSchema,
      name: z.string(),
      active: z.boolean(),
      isArchived: z.boolean().optional(),
      nodes: z.array(
        z.object({ name: z.string(), type: z.string(), disabled: z.boolean().optional() }),
      ),
      connections: z.record(
        z.string(),
        z.object({
          main: z.array(z.array(z.object({ node: z.string() })).nullable()).optional(),
        }),
      ),
    }),
  ),
  nextCursor: z.string().nullish(),
});

const runPageSchema = z.object({
  // eslint-disable-next-line id-denylist -- field name of the n8n API
  data: z.array(
    z.object({
      workflowId: z.string(),
      status: n8nRunStatusSchema.catch('unknown'),
      startedAt: z.string().nullish(),
    }),
  ),
});

const stoppedRunPageSchema = z.object({
  // eslint-disable-next-line id-denylist -- field name of the n8n API
  data: z.array(z.object({ id: runIdSchema, stoppedAt: z.string().nullish() })),
});

const itemsSchema = z.array(z.object({ json: z.unknown() })).nullish();
const waitingRunSchema = z.object({
  id: runIdSchema,
  workflowId: n8nFlowIdSchema,
  // eslint-disable-next-line id-denylist -- field name of the n8n API
  data: z.object({
    resultData: z.object({
      lastNodeExecuted: z.string(),
      runData: z.record(
        z.string(),
        z.array(
          z.object({
            source: z
              .array(
                z
                  .object({
                    previousNode: z.string(),
                    previousNodeOutput: z.number().int().default(0),
                    previousNodeRun: z.number().int().default(0),
                  })
                  .nullable(),
              )
              .default([]),
            // eslint-disable-next-line id-denylist -- field name of the n8n API
            data: z.object({ main: z.array(itemsSchema).optional() }).optional(),
          }),
        ),
      ),
    }),
  }),
});

const createdFlowSchema = z.object({ id: n8nFlowIdSchema });
const refusalSchema = z.object({ message: z.string() });

@Injectable()
export class HttpN8nGateway implements N8nGateway {
  async listFlows(
    credentials: N8nCredentials,
  ): Promise<{ flows: N8nFlowSummary[]; truncated: boolean }> {
    const flows: N8nFlowSummary[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < PAGE_LIMIT; page += 1) {
      const query: URLSearchParams = new URLSearchParams({
        limit: String(PAGE_SIZE),
        excludePinnedData: 'true',
        ...(cursor === null ? {} : { cursor }),
      });
      const answer: z.infer<typeof flowPageSchema> = parseAnswer(
        flowPageSchema,
        await requestList(credentials, `/workflows?${query}`),
      );
      for (const { id, name, active, isArchived, nodes, connections } of answer.data) {
        if (isArchived === true) continue;
        flows.push({ id, name, active, stepNames: listStepNames(nodes, connections) });
      }
      cursor = answer.nextCursor ?? null;
      if (cursor === null) return { flows, truncated: false };
    }
    return { flows, truncated: true };
  }

  async listLatestRuns(credentials: N8nCredentials): Promise<N8nLatestRun[]> {
    const { data: runs } = parseAnswer(
      runPageSchema,
      await requestList(credentials, `/executions?limit=${PAGE_SIZE}`),
    );
    const latestByFlow = new Map<string, N8nLatestRun>();
    // n8n lists the newest first.
    for (const { workflowId, status, startedAt } of runs) {
      if (latestByFlow.has(workflowId)) continue;
      latestByFlow.set(workflowId, {
        flowId: workflowId,
        status,
        startedAt: startedAt ?? null,
      });
    }
    return [...latestByFlow.values()];
  }

  async createFlow(credentials: N8nCredentials, flow: N8nFlowDefinition): Promise<{ id: string }> {
    let answer: N8nAnswer;
    try {
      answer = await sendRequest(credentials, 'POST', '/workflows', flow);
    } catch (error) {
      throw wasNeverSent(error) ? describeLostConnection(error) : uncertainCreation(error);
    }
    if (answer.status >= 500) throw uncertainCreation();
    if (answer.status !== 200 && answer.status !== 201) throw describeRefusal(answer);
    const created = createdFlowSchema.safeParse(readJson(answer.text));
    if (!created.success) throw uncertainCreation();
    return created.data;
  }

  async setFlowActive(credentials: N8nCredentials, flowId: string, active: boolean): Promise<void> {
    const action = active ? 'activate' : 'deactivate';
    const answer = await requestOrExplain(
      credentials,
      'POST',
      `/workflows/${encodeURIComponent(flowId)}/${action}`,
      {},
    );
    if (answer.status !== 200) throw describeRefusal(answer);
  }

  async listWaitingRuns(credentials: N8nCredentials, flowId: string): Promise<StoppedRun[]> {
    const query = new URLSearchParams({
      status: 'waiting',
      workflowId: flowId,
      // ponytail: only the newest 100 are seen; read more pages when a flow keeps more waiting.
      limit: String(PAGE_SIZE),
    });
    const { data: runs } = parseAnswer(
      stoppedRunPageSchema,
      await requestList(credentials, `/executions?${query}`),
    );
    return runs.map(({ id, stoppedAt }) => ({ runId: id, stoppedAt: stoppedAt ?? null }));
  }

  async readWaitingRun(credentials: N8nCredentials, runId: string): Promise<WaitingRun | null> {
    const path = `/executions/${encodeURIComponent(runId)}?includeData=true`;
    const answer = await requestOrExplain(credentials, 'GET', path);
    // n8n's own 404 is JSON; one of a proxy says nothing about the run.
    if (answer.status === 404 && refusalSchema.safeParse(readJson(answer.text)).success) {
      return null;
    }
    requireListAnswer(answer);
    const { status } = parseAnswer(z.object({ status: z.string() }), answer);
    if (status !== 'waiting') return null;
    const { id, workflowId, data: content } = parseAnswer(waitingRunSchema, answer);
    const { lastNodeExecuted: waitNode, runData } = content.resultData;
    const rounds = runData[waitNode] ?? [];
    const source = rounds.at(-1)?.source[0];
    const previousRound =
      source && runData[source.previousNode]?.[source.previousNodeRun]?.data?.main;
    const items = (previousRound && previousRound[source.previousNodeOutput]) ?? [];
    return {
      runId: id,
      flowId: workflowId,
      waitNode,
      waitRound: Math.max(rounds.length - 1, 0),
      items: items.map(({ json }) => json),
    };
  }

  async resumeRun(resumeUrl: string, body: unknown): Promise<'accepted' | 'unclear'> {
    try {
      const response = await fetch(resumeUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      await response.body?.cancel();
      return response.ok ? 'accepted' : 'unclear';
    } catch {
      // The error may quote the address, and whether it arrived is unknown either way.
      return 'unclear';
    }
  }
}

interface N8nAnswer {
  status: number;
  /** null: over the size limit. */
  text: string | null;
}

async function sendRequest(
  { baseUrl, apiKey }: N8nCredentials,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<N8nAnswer> {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    // The key goes to the server the user typed, never to where it points.
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      accept: 'application/json',
      'x-n8n-api-key': apiKey,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, text: await readTextWithinLimit(response) };
}

async function readTextWithinLimit(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the download.
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > ANSWER_LIMIT_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function requestOrExplain(...request: Parameters<typeof sendRequest>): Promise<N8nAnswer> {
  try {
    return await sendRequest(...request);
  } catch (error) {
    throw describeLostConnection(error);
  }
}

async function requestList(credentials: N8nCredentials, path: string): Promise<N8nAnswer> {
  return requireListAnswer(await requestOrExplain(credentials, 'GET', path));
}

function requireListAnswer(answer: N8nAnswer): N8nAnswer {
  if (answer.status === 404) {
    throw new ValidationError(
      'Không thấy API của n8n ở địa chỉ này. Kiểm tra URL; n8n cloud bản dùng thử không có API.',
      { code: 'N8N_API_MISSING' },
    );
  }
  if (answer.status !== 200) throw describeRefusal(answer);
  return answer;
}

function parseAnswer<Output>(schema: z.ZodType<Output>, answer: N8nAnswer): Output {
  const parsed = schema.safeParse(readJson(answer.text));
  if (!parsed.success) {
    throw new EngineUnavailableError(
      answer.text === null
        ? 'n8n trả lời quá dài (trên 5 MB).'
        : 'Câu trả lời không giống của n8n. Kiểm tra URL và phiên bản n8n.',
      // No cause: zod's paths quote step names, and the cause is logged.
      { code: 'N8N_ANSWER_INVALID' },
    );
  }
  return parsed.data;
}

/** undefined when it is not JSON: no schema here accepts that. */
function readJson(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Never answers 401 to the browser: that means aiteam's own session has ended. */
function describeRefusal({ status, text }: N8nAnswer): AppError {
  if (status === 401 || status === 403) {
    return new ValidationError(
      `n8n từ chối API key (HTTP ${status}). Kiểm tra key và quyền của key.`,
      { code: 'N8N_KEY_REJECTED' },
    );
  }
  if (status >= 300 && status < 400) {
    return new ValidationError(
      `n8n chuyển hướng sang địa chỉ khác (HTTP ${status}). Nhập đúng địa chỉ cuối cùng.`,
      { code: 'N8N_REDIRECTED' },
    );
  }
  if (status === 429 || status >= 500) {
    return new EngineUnavailableError(`n8n đang bận hoặc lỗi (HTTP ${status}). Thử lại sau.`, {
      code: 'N8N_UNAVAILABLE',
    });
  }
  const refusal = refusalSchema.safeParse(readJson(text));
  const reason = refusal.success ? refusal.data.message.slice(0, REASON_MAX_LENGTH) : '';
  return new ValidationError(`n8n từ chối (HTTP ${status}). ${reason}`.trim(), {
    code: 'N8N_REJECTED',
    // n8n names the steps of the user's flow.
    hasPrivateMessage: true,
  });
}

function describeLostConnection(cause: unknown): AppError {
  return new EngineUnavailableError('Không kết nối được n8n. Kiểm tra n8n đang chạy và đúng URL.', {
    code: 'N8N_UNAVAILABLE',
    cause,
  });
}

function uncertainCreation(cause?: unknown): AppError {
  return new ValidationError('Không rõ n8n đã tạo luồng chưa. Mở n8n kiểm tra trước khi tạo lại.', {
    code: 'N8N_CREATE_UNCERTAIN',
    cause,
  });
}

function wasNeverSent(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return (
    cause instanceof Error &&
    'code' in cause &&
    typeof cause.code === 'string' &&
    NOT_CONNECTED_CODES.has(cause.code)
  );
}
