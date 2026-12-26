import { inspect } from 'node:util';
/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../../../shared/errors/app-error';
import { type FakeN8n, startFakeN8n } from '../../../../test-support/fake-n8n';
import { readHandover } from '../../domain/handover';
import recorded from './__fixtures__/n8n-api.json';
import waiting from './__fixtures__/n8n-waiting-runs.json';
import { HttpN8nGateway } from './http-n8n.gateway';

const WORKFLOWS = '/api/v1/workflows';
const EXECUTIONS = '/api/v1/executions';
const FLOW = { name: 'Luồng', nodes: [], connections: {}, settings: {} };
const flow = (id: string, change: object = {}) => ({
  id,
  name: id,
  active: false,
  isArchived: false,
  nodes: [],
  connections: {},
  ...change,
});

describe('HttpN8nGateway', () => {
  let n8n: FakeN8n;
  const gateway = new HttpN8nGateway();

  beforeEach(async () => {
    n8n = await startFakeN8n();
  });

  afterEach(async () => {
    await n8n.close();
  });

  const failureOf = async (pending: Promise<unknown>): Promise<AppError> => {
    const error: unknown = await pending.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(AppError);
    expect(
      JSON.stringify([(error as AppError).message, (error as AppError).details]),
    ).not.toContain(n8n.apiKey);
    return error as AppError;
  };

  it('reads a real n8n answer', async () => {
    n8n.respondWith('GET', WORKFLOWS, () => recorded.listFlows);
    n8n.respondWith('GET', EXECUTIONS, () => recorded.listExecutions);
    const { flows, truncated } = await gateway.listFlows(n8n);
    expect(truncated).toBe(false);
    expect(flows.find(({ name }) => name === 'Mẫu ghi API')).toEqual({
      id: recorded.createFlow.body.id,
      name: 'Mẫu ghi API',
      active: false,
      stepNames: ['Mỗi phút', 'Ghi ngày', 'Kết thúc'],
    });
    // Newest first, one per flow.
    expect(await gateway.listLatestRuns(n8n)).toEqual([
      {
        flowId: recorded.createFlow.body.id,
        status: 'success',
        startedAt: recorded.listExecutions.body.data[0]?.startedAt,
      },
    ]);
  });

  it('creates and toggles as n8n answers', async () => {
    n8n.respondWith('POST', WORKFLOWS, () => recorded.createFlow);
    expect(await gateway.createFlow(n8n, FLOW)).toEqual({ id: recorded.createFlow.body.id });
    expect(n8n.requests[0]?.body).toEqual(FLOW);
    n8n.respondWith('POST', `${WORKFLOWS}/f1/deactivate`, () => recorded.deactivateFlow);
    await gateway.setFlowActive(n8n, 'f1', false);
    n8n.respondWith('POST', `${WORKFLOWS}/f1/activate`, () => recorded.activateRefused);
    const error = await failureOf(gateway.setFlowActive(n8n, 'f1', true));
    expect(error.code).toBe('N8N_REJECTED');
    expect(error.message).toContain('Missing required credential: telegramApi');
  });

  it('reads every page and hides archived flows', async () => {
    n8n.respondWith('GET', WORKFLOWS, ({ query }) =>
      query.get('cursor') === null
        ? { status: 200, body: { data: [flow('a'), flow('b')], nextCursor: 'c+/=1' } }
        : {
            status: 200,
            body: { data: [flow('c'), flow('d', { isArchived: true })], nextCursor: null },
          },
    );
    const { flows, truncated } = await gateway.listFlows(n8n);
    expect(flows.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(truncated).toBe(false);
    expect(n8n.requests[1]?.query.get('cursor')).toBe('c+/=1');
  });

  it('stops after five pages and says so', async () => {
    n8n.respondWith('GET', WORKFLOWS, () => ({
      status: 200,
      body: { data: [flow('a')], nextCursor: 'more' },
    }));
    expect((await gateway.listFlows(n8n)).truncated).toBe(true);
    expect(n8n.requests).toHaveLength(5);
  });

  it('lists a status it does not know, and runs without a start', async () => {
    n8n.runs = [{ id: '1', workflowId: 'a', status: 'brand-new', startedAt: null }];
    expect(await gateway.listLatestRuns(n8n)).toEqual([
      { flowId: 'a', status: 'unknown', startedAt: null },
    ]);
  });

  it.each([
    [401, { message: 'Unauthorized' }, 'N8N_KEY_REJECTED'],
    [403, { message: 'Forbidden' }, 'N8N_KEY_REJECTED'],
    [404, 'Not Found', 'N8N_API_MISSING'],
    [400, { message: 'no' }, 'N8N_REJECTED'],
    [302, '', 'N8N_REDIRECTED'],
    [429, {}, 'N8N_UNAVAILABLE'],
    [503, 'busy', 'N8N_UNAVAILABLE'],
    [200, '<!DOCTYPE html><html></html>', 'N8N_ANSWER_INVALID'],
    [200, { data: 'x' }, 'N8N_ANSWER_INVALID'],
  ])('explains a list answered with %i %j', async (status, body, code) => {
    n8n.respondWith('GET', WORKFLOWS, () => ({ status, body }));
    expect((await failureOf(gateway.listFlows(n8n))).code).toBe(code);
  });

  it('keeps step names out of the error a strange flow causes', async () => {
    n8n.respondWith('GET', WORKFLOWS, () => ({
      status: 200,
      body: { data: [flow('a', { connections: { 'Bước riêng': 5 } })], nextCursor: null },
    }));
    const error = await failureOf(gateway.listFlows(n8n));
    expect(error.code).toBe('N8N_ANSWER_INVALID');
    expect(inspect(error, { depth: 8 })).not.toContain('Bước riêng');
  });

  it('refuses an answer over 5 MB', async () => {
    n8n.respondWith('GET', WORKFLOWS, () => ({
      status: 200,
      body: { data: [flow('a', { name: 'x'.repeat(5 * 1024 * 1024) })], nextCursor: null },
    }));
    expect((await failureOf(gateway.listFlows(n8n))).code).toBe('N8N_ANSWER_INVALID');
  });

  it('never follows a redirect', async () => {
    const other = await startFakeN8n();
    try {
      n8n.respondWith('GET', WORKFLOWS, () => ({
        status: 302,
        headers: { location: `${other.baseUrl}${WORKFLOWS}` },
      }));
      await failureOf(gateway.listFlows(n8n));
      expect(other.requests).toHaveLength(0);
    } finally {
      await other.close();
    }
  });

  it('says when n8n is not there', async () => {
    const credentials = { baseUrl: n8n.baseUrl, apiKey: n8n.apiKey };
    await n8n.close();
    expect((await failureOf(gateway.listFlows(credentials))).code).toBe('N8N_UNAVAILABLE');
    // Nothing was sent, so nothing can have been created.
    expect((await failureOf(gateway.createFlow(credentials, FLOW))).code).toBe('N8N_UNAVAILABLE');
    n8n = await startFakeN8n();
  });

  it.each([
    ['cut', () => 'drop' as const],
    ['500', () => ({ status: 500, body: {} })],
    ['unreadable', () => ({ status: 200, body: 'ok' })],
  ])('creates once when the answer is lost (%s)', async (_label, responder) => {
    n8n.respondWith('POST', WORKFLOWS, responder);
    expect((await failureOf(gateway.createFlow(n8n, FLOW))).code).toBe('N8N_CREATE_UNCERTAIN');
    expect(n8n.requests).toHaveLength(1);
  });

  describe('runs that wait', () => {
    const readRecorded = (name: keyof typeof waiting) => {
      n8n.respondWith('GET', `${EXECUTIONS}/7`, () => waiting[name]);
      return gateway.readWaitingRun(n8n, '7');
    };

    it('lists them for one flow, without their content', async () => {
      n8n.respondWith('GET', EXECUTIONS, () => waiting.listWaiting);
      const flowId = waiting.oneItem.body.workflowId;
      expect(await gateway.listWaitingRuns(n8n, flowId)).toEqual([
        { runId: waiting.oneItem.body.id, stoppedAt: waiting.oneItem.body.stoppedAt },
      ]);
      const { query } = n8n.requests.at(-1)!;
      expect(Object.fromEntries(query)).toEqual({
        status: 'waiting',
        workflowId: flowId,
        limit: '100',
      });
    });

    it.each([
      ['oneItem', 'Chờ', 0, 'valid'],
      ['twoBranches', 'Chờ B', 0, 'valid'],
      ['twoItems', 'Chờ', 0, 'invalid'],
      ['ownWait', 'Chờ', 0, 'foreign'],
    ] as const)('reads a real run: %s', async (name, waitNode, waitRound, kind) => {
      const waitingRun = await readRecorded(name);
      expect(waitingRun).toMatchObject({
        runId: waiting[name].body.id,
        flowId: waiting[name].body.workflowId,
        waitNode,
        waitRound,
      });
      expect(readHandover(waitingRun!, 'http://localhost:5679').kind).toBe(kind);
    });

    it('reads the current round of a loop', async () => {
      const waitingRun = await readRecorded('secondRound');
      expect(waitingRun).toMatchObject({ waitNode: 'Chờ', waitRound: 1 });
      expect(readHandover(waitingRun!, 'http://localhost:5679')).toMatchObject({
        kind: 'valid',
        stepId: 'buoc',
        input: '2',
      });
    });

    it('says when a run no longer waits or is gone', async () => {
      expect(await readRecorded('finished')).toBeNull();
      expect(await readRecorded('missing')).toBeNull();
    });

    it('does not take the 404 of another server for a deleted run', async () => {
      n8n.respondWith('GET', `${EXECUTIONS}/7`, () => ({ status: 404, body: '<html>' }));
      expect((await failureOf(gateway.readWaitingRun(n8n, '7'))).code).toBe('N8N_API_MISSING');
    });
  });
});
