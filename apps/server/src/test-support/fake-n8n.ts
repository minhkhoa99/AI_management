/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeN8nRequest {
  method: string;
  /** Path without the query. */
  path: string;
  query: URLSearchParams;
  body: unknown;
  apiKey: string | undefined;
}

export interface FakeN8nReply {
  status: number;
  /** A string is sent as it is; anything else as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
}

/** 'drop': the request arrived, the connection is cut without an answer. */
type FakeN8nResponder = (request: FakeN8nRequest) => FakeN8nReply | 'drop';

interface FakeFlow {
  id: string;
  name: string;
  active: boolean;
  isArchived?: boolean;
  nodes: unknown[];
  connections: Record<string, unknown>;
}

/** One stop at a Wait node: what came into it, and which round of a loop it is. */
export interface FakeWait {
  node?: string;
  round?: number;
  items: unknown[];
}

interface FakeWaitingRun {
  id: string;
  flowId: string;
  waits: FakeWait[];
  /** Index of the wait it stands at; past the last one: finished. */
  position: number;
}

export interface FakeN8n {
  baseUrl: string;
  apiKey: string;
  flows: FakeFlow[];
  runs: Array<{ id: string; workflowId: string; status: string; startedAt: string | null }>;
  /** Every request, those with a wrong key included. */
  requests: FakeN8nRequest[];
  /** Replaces the answer of one route, such as ('GET', '/api/v1/workflows'). */
  respondWith(method: string, path: string, responder: FakeN8nResponder): void;
  /** Requests arrive, answers wait for `released`. */
  delayAnswers(released: Promise<void>): void;
  /** A run that stops at each of `waits` in turn; every wait shares one address, as on n8n. */
  startRun(id: string, flowId: string, waits: FakeWait[]): void;
  stopRun(id: string): void;
  /** An item that hands `input` to a step. */
  handOver(runId: string, stepId: string, input: unknown): unknown;
  /** Bodies posted to waiting runs, with the wait that took them. */
  answers: Array<{ runId: string; node: string; round: number; body: unknown }>;
  close(): Promise<void>;
}

const SIGNATURE = 'chu-ky-bi-mat';

/** The part of the n8n public API aiteam uses, on a real local port. */
export async function startFakeN8n(): Promise<FakeN8n> {
  const responders = new Map<string, FakeN8nResponder>();
  let released = Promise.resolve();
  const waitingRuns = new Map<string, FakeWaitingRun>();
  const answerRequest = (request: FakeN8nRequest): FakeN8nReply | 'drop' => {
    const custom = responders.get(`${request.method} ${request.path}`);
    if (custom !== undefined) return custom(request);
    if (request.path === '/api/v1/executions' && request.query.get('status') === 'waiting') {
      const flowId = request.query.get('workflowId');
      const runs = [...waitingRuns.values()]
        .filter((run) => run.flowId === flowId && run.position < run.waits.length)
        .map((run) => ({ id: run.id, stoppedAt: `lần ${run.position}` }));
      return { status: 200, body: { data: runs.reverse(), nextCursor: null } };
    }
    const [, runId] = /^\/api\/v1\/executions\/([^/]+)$/.exec(request.path) ?? [];
    if (runId !== undefined) {
      const run = waitingRuns.get(runId);
      return run === undefined
        ? { status: 404, body: { message: 'Not Found' } }
        : { status: 200, body: describeRun(run) };
    }
    if (request.path === '/api/v1/executions') {
      return { status: 200, body: { data: fake.runs, nextCursor: null } };
    }
    if (request.path === '/api/v1/workflows') {
      if (request.method === 'GET') {
        return { status: 200, body: { data: fake.flows, nextCursor: null } };
      }
      const flow = {
        ...(request.body as Omit<FakeFlow, 'id' | 'active'>),
        id: `flow${fake.flows.length + 1}`,
        active: false,
      };
      fake.flows.push(flow);
      return { status: 200, body: flow };
    }
    const [, flowId, action] =
      /^\/api\/v1\/workflows\/([^/]+)\/(activate|deactivate)$/.exec(request.path) ?? [];
    const flow = fake.flows.find(({ id }) => id === flowId);
    if (flow === undefined) return { status: 404, body: { message: 'Not Found' } };
    flow.active = action === 'activate';
    return { status: 200, body: flow };
  };

  const resumeRun = (request: FakeN8nRequest): FakeN8nReply => {
    const run = waitingRuns.get(request.path.split('/')[2] ?? '');
    const wait = run?.waits[run.position];
    if (request.query.get('signature') !== SIGNATURE) return { status: 401 };
    if (run === undefined) return { status: 404 };
    if (wait === undefined) return { status: 409 };
    fake.answers.push({
      runId: run.id,
      node: wait.node ?? 'Chờ aiteam',
      round: wait.round ?? 0,
      body: request.body,
    });
    run.position += 1;
    return { status: 200, body: { message: 'Workflow was started' } };
  };
  const answerResume = (request: FakeN8nRequest): FakeN8nReply | 'drop' =>
    responders.get(`${request.method} ${request.path}`)?.(request) ?? resumeRun(request);

  const server = createServer((request, response) => {
    void readBody(request).then(async (body) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const received = {
        method: request.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        body,
        apiKey: request.headers['x-n8n-api-key']?.toString(),
      };
      fake.requests.push(received);
      await released;
      const reply = received.path.startsWith('/webhook-waiting/')
        ? answerResume(received)
        : received.apiKey === fake.apiKey
          ? answerRequest(received)
          : { status: 401, body: { message: 'Unauthorized' } };
      if (reply === 'drop') {
        request.socket.destroy();
        return;
      }
      response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
      response.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const fake: FakeN8n = {
    baseUrl: `http://localhost:${(server.address() as AddressInfo).port}`,
    apiKey: 'fake-n8n-api-key-0001',
    flows: [],
    runs: [],
    requests: [],
    answers: [],
    delayAnswers: (until) => {
      released = until;
    },
    startRun: (id, flowId, waits) => {
      waitingRuns.set(id, { id, flowId, waits, position: 0 });
    },
    stopRun: (id) => {
      waitingRuns.delete(id);
    },
    handOver: (runId, stepId, input) => ({
      aiteam: { version: 1, stepId },
      input,
      resumeUrl: `${fake.baseUrl}/webhook-waiting/${runId}?signature=${SIGNATURE}`,
    }),
    respondWith: (method, path, responder) => {
      responders.set(`${method} ${path}`, responder);
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return fake;
}

function describeRun(run: FakeWaitingRun): unknown {
  const wait = run.waits[run.position];
  if (wait === undefined) return { id: run.id, workflowId: run.flowId, status: 'success' };
  const node = wait.node ?? 'Chờ aiteam';
  const round = wait.round ?? 0;
  return {
    id: run.id,
    workflowId: run.flowId,
    status: 'waiting',
    data: {
      resultData: {
        lastNodeExecuted: node,
        runData: {
          Giao: [{ data: { main: [wait.items.map((json) => ({ json }))] } }],
          [node]: Array.from({ length: round + 1 }, () => ({
            source: [{ previousNode: 'Giao' }],
          })),
        },
      },
    },
  };
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? null : (JSON.parse(text) as unknown);
}
