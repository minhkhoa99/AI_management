import { n8nConnectionSchema, n8nFlowListSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeN8n, startFakeN8n } from '../../test-support/fake-n8n';
import { ScriptedEngine } from '../../test-support/scripted-engine';
import { startTestApplication, type TestApplication } from '../../test-support/test-application';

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
});
