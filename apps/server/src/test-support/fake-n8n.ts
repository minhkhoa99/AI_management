/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeN8nRequest {
  method: string;
  /** Path without the query. */
  path: string;
  query: URLSearchParams;
  body: unknown;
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

export interface FakeN8n {
  baseUrl: string;
  apiKey: string;
  flows: FakeFlow[];
  runs: Array<{ id: string; workflowId: string; status: string; startedAt: string | null }>;
  /** Every request, those with a wrong key included. */
  requests: FakeN8nRequest[];
  /** Replaces the answer of one route, such as ('GET', '/api/v1/workflows'). */
  respondWith(method: string, path: string, responder: FakeN8nResponder): void;
  close(): Promise<void>;
}

/** The part of the n8n public API aiteam uses, on a real local port. */
export async function startFakeN8n(): Promise<FakeN8n> {
  const responders = new Map<string, FakeN8nResponder>();
  const answerRequest = (request: FakeN8nRequest): FakeN8nReply | 'drop' => {
    const custom = responders.get(`${request.method} ${request.path}`);
    if (custom !== undefined) return custom(request);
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

  const server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const received = {
        method: request.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        body,
      };
      fake.requests.push(received);
      const reply =
        request.headers['x-n8n-api-key'] === fake.apiKey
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

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? null : (JSON.parse(text) as unknown);
}
