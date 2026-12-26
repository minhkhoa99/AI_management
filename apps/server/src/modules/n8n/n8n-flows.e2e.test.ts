import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import {
  createdN8nFlowSchema,
  n8nConnectionSchema,
  n8nFlowListSchema,
  n8nFlowProposalSchema,
  SESSION_COOKIE_NAME,
} from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_LOGGER, type AppLogger } from '../../shared/logging/app-logger';
import { type FakeN8n, startFakeN8n } from '../../test-support/fake-n8n';
import { ScriptedEngine } from '../../test-support/scripted-engine';
import {
  startTestApplication,
  TEST_LISTEN_PORT,
  TEST_SESSION_TOKEN,
  type TestApplication,
} from '../../test-support/test-application';

const WORKFLOWS = '/api/v1/workflows';

describe('n8n flows', () => {
  let app: TestApplication;
  let engine: ScriptedEngine;
  let n8n: FakeN8n;
  let connectionUrl: string;

  const connectTo = async (apiKey: string) => {
    const saved = await app.callApi('POST', '/api/n8n/connections', {
      name: 'n8n',
      baseUrl: n8n.baseUrl,
      apiKey,
    });
    return `/api/n8n/connections/${n8nConnectionSchema.parse(saved.body).id}`;
  };

  beforeEach(async () => {
    n8n = await startFakeN8n();
    engine = new ScriptedEngine();
    app = await startTestApplication(':memory:', { agentEngineOverride: engine });
    connectionUrl = await connectTo(n8n.apiKey);
    n8n.flows = [
      {
        id: 'abc',
        name: 'Bài viết',
        active: false,
        nodes: [{ name: 'Giờ', type: 'n8n-nodes-base.scheduleTrigger' }],
        connections: {},
      },
    ];
  });

  afterEach(async () => {
    await app.closeApplication();
    await n8n.close();
  });

  describe('list, check, toggle', () => {
    it('lists flows with their latest run', async () => {
      n8n.runs = [{ id: '1', workflowId: 'abc', status: 'waiting', startedAt: '2026-12-26' }];
      const listed = await app.callApi('GET', `${connectionUrl}/flows`);
      expect(n8nFlowListSchema.parse(listed.body)).toEqual({
        flows: [
          {
            id: 'abc',
            name: 'Bài viết',
            active: false,
            stepNames: ['Giờ'],
            lastRun: { status: 'waiting', startedAt: '2026-12-26' },
            editorUrl: `${n8n.baseUrl}/workflow/abc`,
            handover: false,
          },
        ],
        truncated: false,
        runsProblem: null,
      });
    });

    it('still lists flows when the runs cannot be read', async () => {
      n8n.respondWith('GET', '/api/v1/executions', () => ({ status: 500 }));
      const listed = await app.callApi('GET', `${connectionUrl}/flows`);
      const { flows, runsProblem } = n8nFlowListSchema.parse(listed.body);
      expect(flows[0]?.lastRun).toBeNull();
      expect(runsProblem).toContain('HTTP 500');
    });

    it('turns a flow on and off', async () => {
      const toggle = (active: boolean) =>
        app.callApi('PATCH', `${connectionUrl}/flows/abc/active`, { active });
      expect((await toggle(true)).statusCode).toBe(204);
      expect(n8n.flows[0]?.active).toBe(true);
      expect((await toggle(false)).statusCode).toBe(204);
      expect(n8n.flows[0]?.active).toBe(false);
    });

    it('gives the reason of n8n when a flow cannot be turned on', async () => {
      n8n.respondWith('POST', `${WORKFLOWS}/abc/activate`, () => ({
        status: 400,
        body: { message: 'Missing required credential: telegramApi' },
      }));
      const answer = await app.callApi('PATCH', `${connectionUrl}/flows/abc/active`, {
        active: true,
      });
      expect(answer).toMatchObject({ statusCode: 400, body: { error: { code: 'N8N_REJECTED' } } });
      expect(JSON.stringify(answer.body)).toContain('telegramApi');
    });

    it('never sends an id that changes the path', async () => {
      for (const flowId of ['a%2F..%2Fb', '..%2F..', 'a%3Fb']) {
        const answer = await app.callApi('PATCH', `${connectionUrl}/flows/${flowId}/active`, {
          active: true,
        });
        expect(answer.statusCode).toBe(400);
      }
      expect(n8n.requests).toHaveLength(0);
    });

    it('explains a server that is off', async () => {
      await n8n.close();
      expect(await app.callApi('GET', `${connectionUrl}/flows`)).toMatchObject({
        statusCode: 503,
        body: { error: { code: 'N8N_UNAVAILABLE' } },
      });
      expect(await app.callApi('POST', `${connectionUrl}/checks`)).toMatchObject({
        statusCode: 200,
        body: { ok: false },
      });
    });

    it('checks the key, without looking like an ended session', async () => {
      expect(await app.callApi('POST', `${connectionUrl}/checks`)).toEqual({
        statusCode: 200,
        body: { ok: true, problem: null },
      });
      const wrongKey = await connectTo('wrong-key-0000000');
      const checked = await app.callApi('POST', `${wrongKey}/checks`);
      expect(checked).toMatchObject({ statusCode: 200, body: { ok: false } });
      expect(JSON.stringify(checked.body)).toContain('API key');
      expect((await app.callApi('GET', `${wrongKey}/flows`)).statusCode).toBe(400);
    });
  });

  describe('AI drafts', () => {
    const step = (name: string, type: string, typeVersion: number, parameters = {}) => ({
      name,
      type: `n8n-nodes-base.${type}`,
      typeVersion,
      parameters,
    });
    const draft = {
      name: 'Tin mỗi sáng',
      nodes: [
        step('Giờ', 'scheduleTrigger', 1.2),
        step('Gửi', 'telegram', 1.2, { chatId: 'ĐIỀN_CHAT_ID' }),
      ],
      links: [{ from: 'Giờ', output: 0, to: 'Gửi', input: 0 }],
    };
    const refusedDraft = {
      ...draft,
      nodes: [draft.nodes[0], step('Gửi', 'executeCommand', 1, { command: 'whoami' })],
    };
    const answer = (value: unknown) =>
      Promise.resolve(`Đây:\n<aiteam-flow>${JSON.stringify(value)}</aiteam-flow>`);
    const propose = (change = {}) =>
      app.callApi('POST', `${connectionUrl}/flow-proposals`, {
        goal: 'Việc bí mật mỗi sáng',
        provider: 'claude_code',
        ...change,
      });
    const errorCodeOf = (body: unknown) => (body as { error: { code: string } }).error.code;

    it('drafts without touching n8n', async () => {
      engine.respond = () => answer(draft);
      const proposed = await propose();
      expect(proposed.statusCode, JSON.stringify(proposed.body)).toBe(200);
      expect(n8nFlowProposalSchema.parse(proposed.body)).toEqual({
        draft,
        nodesToReview: [],
        newSteps: [],
        credentialsNeeded: [{ nodeName: 'Gửi', label: 'Telegram' }],
      });
      expect(engine.requests).toHaveLength(1);
      expect(engine.requests[0]).toMatchObject({
        workspaceRoot: null,
        permissions: { accessLevel: 'read_only', networkAccess: false },
      });
      expect(n8n.requests).toHaveLength(0);
    });

    it('changes a draft from feedback', async () => {
      engine.respond = () => answer(draft);
      await propose({ revision: { draft, feedback: 'Đổi sang 7 giờ' } });
      expect(engine.requests[0]?.prompt).toContain('Đổi sang 7 giờ');
      expect(engine.requests[0]?.prompt).toContain('Tin mỗi sáng');
    });

    it('asks once more when the draft cannot be used', async () => {
      engine.respond = () => answer(engine.requests.length === 1 ? refusedDraft : draft);
      expect((await propose()).statusCode).toBe(200);
      expect(engine.requests).toHaveLength(2);
      expect(engine.requests[1]?.prompt).toContain(
        'Bước "Gửi" dùng loại không được phép: n8n-nodes-base.executeCommand.',
      );
    });

    it('gives up after the second answer', async () => {
      engine.respond = () =>
        engine.requests.length === 1 ? Promise.resolve('?') : answer(refusedDraft);
      const proposed = await propose();
      expect(errorCodeOf(proposed.body)).toBe('AI_PROPOSAL_INVALID');
      expect(JSON.stringify(proposed.body)).toContain('executeCommand');
      expect(engine.requests).toHaveLength(2);
    });

    it('does not ask again when the engine fails', async () => {
      engine.respond = () => Promise.reject(new Error('hỏng'));
      expect((await propose()).statusCode).toBeGreaterThanOrEqual(400);
      expect(engine.requests).toHaveLength(1);
    });

    it('stops the AI when the user leaves before the answer', async () => {
      const stopped = new Promise<void>((resolve) => {
        engine.respond = (_request, signal) =>
          new Promise((_answer, reject) => {
            signal.addEventListener('abort', () => {
              resolve();
              reject(new Error('stopped'));
            });
          });
      });
      await app.application.listen(0, '127.0.0.1');
      const { port } = app.application.getHttpServer().address() as AddressInfo;
      const host = `127.0.0.1:${TEST_LISTEN_PORT}`;
      const leaving = httpRequest({
        port,
        host: '127.0.0.1',
        method: 'POST',
        path: `${connectionUrl}/flow-proposals`,
        headers: {
          host,
          origin: `http://${host}`,
          cookie: `${SESSION_COOKIE_NAME}=${TEST_SESSION_TOKEN}`,
          'content-type': 'application/json',
        },
      });
      leaving.on('error', () => undefined);
      leaving.end(JSON.stringify({ goal: 'Việc', provider: 'claude_code' }));
      await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
      leaving.destroy();
      await stopped;
      // The next question is not refused as "already running", and no second one was asked.
      engine.respond = () => answer(draft);
      await vi.waitFor(async () => expect((await propose()).statusCode).toBe(200));
      expect(engine.requests).toHaveLength(2);
    });

    it('never logs what the user wrote', async () => {
      const logger = app.application.get<AppLogger>(APP_LOGGER);
      const logged = vi.spyOn(logger, 'info');
      engine.respond = () => answer(draft);
      expect((await propose()).statusCode).toBe(200);
      expect(logged).toHaveBeenCalled();
      expect(JSON.stringify(logged.mock.calls)).not.toMatch(/bí mật|Tin mỗi sáng/);
    });

    it('never logs step names inside a refusal', async () => {
      const logger = app.application.get<AppLogger>(APP_LOGGER);
      const logged = [vi.spyOn(logger, 'warn'), vi.spyOn(logger, 'error')];
      n8n.respondWith('POST', `${WORKFLOWS}/abc/activate`, () => ({
        status: 400,
        body: { message: 'Node "Gửi": Missing required credential' },
      }));
      const refused = await app.callApi('PATCH', `${connectionUrl}/flows/abc/active`, {
        active: true,
      });
      expect(JSON.stringify(refused.body)).toContain('Gửi');
      await app.callApi('POST', `${connectionUrl}/flows`, { draft: refusedDraft });
      engine.respond = () => answer(refusedDraft);
      expect(errorCodeOf((await propose()).body)).toBe('AI_PROPOSAL_INVALID');

      const written = inspect(
        logged.flatMap((spy) => spy.mock.calls),
        { depth: 5 },
      );
      for (const code of ['N8N_REJECTED', 'N8N_DRAFT_INVALID', 'AI_PROPOSAL_INVALID']) {
        expect(written).toContain(code);
      }
      expect(written).not.toMatch(/Gửi|executeCommand/);
    });

    it('creates the flow turned off', async () => {
      const created = await app.callApi('POST', `${connectionUrl}/flows`, { draft });
      expect(created.statusCode, JSON.stringify(created.body)).toBe(201);
      expect(createdN8nFlowSchema.parse(created.body)).toEqual({
        id: 'flow2',
        editorUrl: `${n8n.baseUrl}/workflow/flow2`,
      });
      expect(n8n.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
        `POST ${WORKFLOWS}`,
      ]);
      expect(n8n.requests[0]?.body).toMatchObject({
        name: 'Tin mỗi sáng',
        settings: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      expect(JSON.stringify(n8n.requests[0]?.body)).not.toMatch(/"(credentials|active)"/);
    });

    it('checks the draft again before creating it', async () => {
      const created = await app.callApi('POST', `${connectionUrl}/flows`, { draft: refusedDraft });
      expect(created.statusCode).toBe(400);
      expect(errorCodeOf(created.body)).toBe('N8N_DRAFT_INVALID');
      expect(n8n.requests).toHaveLength(0);
    });
  });
});
