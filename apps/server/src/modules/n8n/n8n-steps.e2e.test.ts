/* eslint-disable id-denylist -- `data` is a field name flows on n8n read */
import { n8nConnectionSchema, n8nStepListSchema, n8nStepSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeN8n, startFakeN8n } from '../../test-support/fake-n8n';
import { ScriptedEngine, waitFor } from '../../test-support/scripted-engine';
import {
  DEFAULT_FAKE_LOCAL_ENGINES,
  startTestApplication,
  type TestApplication,
} from '../../test-support/test-application';
import { AnswerStepRequestsUseCase } from './application/use-cases/answer-step-requests.use-case';
import { ReceiveHandoversUseCase } from './application/use-cases/receive-handovers.use-case';

const JSON_RESULT = {
  kind: 'json',
  fields: [{ name: 'nhom', type: 'text', required: true, description: '' }],
};

describe('steps answered by AI alone', { timeout: 60_000 }, () => {
  let app: TestApplication;
  let engine: ScriptedEngine;
  let n8n: FakeN8n;
  let connectionId: string;
  let usedPercent: number;
  let resetsAt: string;

  const stepBody = (changes: object = {}) => ({
    name: 'Phân loại',
    instructions: 'Phân loại email.',
    result: { kind: 'text' },
    reviewPolicy: 'final_review',
    runner: { kind: 'answer', provider: 'claude_code', model: 'haiku' },
    ...changes,
  });
  const createStep = async (changes: object = {}) => {
    const saved = await app.callApi('POST', '/api/n8n/steps', stepBody(changes));
    expect(saved.statusCode, JSON.stringify(saved.body)).toBe(201);
    return n8nStepSchema.parse(saved.body);
  };
  let nextRun = 0;
  const handOver = (stepId: string, input: unknown = 'Email') => {
    const runId = `r${(nextRun += 1)}`;
    n8n.startRun(runId, 'flow', [{ items: [n8n.handOver(runId, stepId, input)] }]);
    // aiteam asks n8n every 10 seconds.
    passTime(10);
    return runId;
  };
  /** What the scheduler does every second, without waiting for it. */
  const workOnce = () => {
    void app.application.get(ReceiveHandoversUseCase).receiveHandovers();
    app.application.get(AnswerStepRequestsUseCase).startAnswering();
  };
  const readRequest = (runId: string) => {
    workOnce();
    return app.database
      .prepare(
        'SELECT status, outcome_json, problem, attempts, run_after FROM n8n_step_requests WHERE execution_id = ?',
      )
      .get(runId) as
      | {
          status: string;
          outcome_json: string | null;
          problem: string | null;
          attempts: number;
          run_after: string | null;
        }
      | undefined;
  };
  const waitForStatus = (runId: string, ...statuses: string[]) =>
    waitFor(
      () => readRequest(runId),
      (request) => request !== undefined && statuses.includes(request.status),
      `${runId} to be ${statuses.join('/')}`,
    );
  const passTime = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

  beforeEach(async () => {
    // Noon: passing a few minutes never changes the day.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) });
    n8n = await startFakeN8n();
    engine = new ScriptedEngine();
    engine.respond = () => Promise.resolve('Hỏi giá');
    usedPercent = 10;
    resetsAt = '';
    app = await startTestApplication(':memory:', {
      agentEngineOverride: engine,
      localEngineAdaptersOverride: {
        ...DEFAULT_FAKE_LOCAL_ENGINES,
        quotaReaders: [
          {
            engine: 'claude_code',
            readEngineQuota: () =>
              Promise.resolve({
                state: 'ok' as const,
                buckets: [
                  {
                    group: null,
                    window: 'five_hour' as const,
                    windowLabel: '5 giờ',
                    remainingPercent: 100 - usedPercent,
                    resetsAt: resetsAt === '' ? null : resetsAt,
                    appliesToModels: null,
                  },
                ],
              }),
          },
        ],
      },
    });
    const saved = await app.callApi('POST', '/api/n8n/connections', {
      name: 'n8n',
      baseUrl: n8n.baseUrl,
      apiKey: n8n.apiKey,
    });
    connectionId = n8nConnectionSchema.parse(saved.body).id;
    app.database
      .prepare("INSERT INTO n8n_flow_permissions (connection_id, flow_id) VALUES (?, 'flow')")
      .run(connectionId);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.closeApplication();
    await n8n.close();
  });

  describe('configuration', () => {
    it('saves, lists, changes and deletes a step', async () => {
      const step = await createStep();
      expect(step).toMatchObject({ dailyLimit: 20, problem: null });
      expect(step.clipboard).toContain(step.id);
      const changed = await app.callApi(
        'PUT',
        `/api/n8n/steps/${step.id}`,
        stepBody({ name: 'Trả lời', result: JSON_RESULT }),
      );
      expect(n8nStepSchema.parse(changed.body)).toMatchObject({
        id: step.id,
        name: 'Trả lời',
        result: JSON_RESULT,
      });
      const listed = await app.callApi('GET', '/api/n8n/steps');
      expect(n8nStepListSchema.parse(listed.body)).toHaveLength(1);
      expect((await app.callApi('DELETE', `/api/n8n/steps/${step.id}`)).statusCode).toBe(204);
      expect((await app.callApi('GET', '/api/n8n/steps')).body).toEqual([]);
      expect((await app.callApi('DELETE', `/api/n8n/steps/${step.id}`)).statusCode).toBe(404);
    });

    it('refuses an engine that is not there', async () => {
      const missing = await app.callApi(
        'POST',
        '/api/n8n/steps',
        stepBody({ runner: { kind: 'answer', provider: 'custom_api', connectionId: 'mat' } }),
      );
      expect(missing.statusCode).toBe(404);
      const none = await app.callApi(
        'POST',
        '/api/n8n/steps',
        stepBody({ runner: { kind: 'answer', provider: 'custom_api' } }),
      );
      expect(none).toMatchObject({
        statusCode: 400,
        body: { error: { code: 'AGENT_CONNECTION_MISSING' } },
      });
    });

    it('keeps a step that still has work', async () => {
      const step = await createStep();
      await waitForStatus(handOver(step.id), 'waiting_approval');
      const refused = { statusCode: 409, body: { error: { code: 'N8N_STEP_BUSY' } } };
      expect(await app.callApi('DELETE', `/api/n8n/steps/${step.id}`)).toMatchObject(refused);
    });
  });

  it('asks an engine without tools, files or network', async () => {
    const step = await createStep();
    const request = await waitForStatus(handOver(step.id, 'Giá bao nhiêu?'), 'waiting_approval');
    expect(engine.requests).toHaveLength(1);
    expect(engine.requests[0]).toMatchObject({
      withoutTools: true,
      workspaceRoot: null,
      resumeSessionRef: null,
      model: 'haiku',
      permissions: { accessLevel: 'read_only', networkAccess: false },
    });
    expect(engine.requests[0]?.prompt).toContain('Giá bao nhiêu?');
    expect(JSON.parse(request?.outcome_json ?? '')).toEqual({
      ok: true,
      text: 'Hỏi giá',
      data: null,
    });
  });

  it('skips the user only when the step says so', async () => {
    const step = await createStep({ reviewPolicy: 'unattended' });
    await waitForStatus(handOver(step.id), 'returning', 'returned');
  });

  it('does one piece of work per step at a time, two in all', async () => {
    const answers = new Map<string, () => void>();
    engine.respond = (request) =>
      new Promise((resolve) => {
        const input = /<aiteam-input>\n(.*)\n/.exec(request.prompt)?.[1] ?? '';
        answers.set(input, () => resolve('xong'));
      });
    const [first, second, third] = [
      await createStep({ name: 'Một' }),
      await createStep({ name: 'Hai' }),
      await createStep({ name: 'Ba' }),
    ];
    const runs = [
      handOver(first.id, '1a'),
      handOver(first.id, '1b'),
      handOver(second.id, '2a'),
      handOver(third.id, '3a'),
    ];
    const waitForSessions = (count: number) =>
      waitFor(
        () => {
          workOnce();
          return [...answers.keys()];
        },
        (inputs) => inputs.length >= count,
        `${count} sessions`,
      );
    await waitForSessions(2);
    // Another pass starts nothing more.
    workOnce();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([...answers.keys()].sort()).toEqual(['1a', '2a']);
    answers.get('1a')?.();
    await waitForSessions(3);
    for (const answer of answers.values()) answer();
    await waitForSessions(4);
    for (const answer of answers.values()) answer();
    for (const runId of runs) await waitForStatus(runId, 'waiting_approval');
  });

  it('leaves work over the limit of a day for tomorrow', async () => {
    const step = await createStep({ dailyLimit: 2 });
    const runs = [handOver(step.id), handOver(step.id), handOver(step.id)];
    await waitForStatus(runs[1] ?? '', 'waiting_approval');
    const waiting = await waitFor(
      () => readRequest(runs[2] ?? ''),
      (request) => typeof request?.problem === 'string',
      'a note about the limit',
    );
    expect(waiting).toMatchObject({ status: 'received' });
    expect(waiting?.problem).toContain('2 việc');
    expect(engine.requests).toHaveLength(2);
    passTime(12 * 3600 + 60);
    await waitForStatus(runs[2] ?? '', 'waiting_approval');
  });

  it('lets waiting work start when the step is changed', async () => {
    const step = await createStep({ dailyLimit: 1 });
    await waitForStatus(handOver(step.id), 'waiting_approval');
    const second = handOver(step.id);
    await waitFor(
      () => readRequest(second),
      (request) => typeof request?.run_after === 'string',
      'a wait until tomorrow',
    );
    await app.callApi('PUT', `/api/n8n/steps/${step.id}`, stepBody({ dailyLimit: 5 }));
    await waitForStatus(second, 'waiting_approval');
  });

  it('asks once more when the answer does not fit', async () => {
    const answers = ['không phải JSON', '{"nhom":"hoi_gia"}'];
    engine.respond = () => Promise.resolve(answers.shift() ?? '');
    const step = await createStep({ result: JSON_RESULT });
    const request = await waitForStatus(handOver(step.id), 'waiting_approval');
    expect(JSON.parse(request?.outcome_json ?? '')).toMatchObject({ data: { nhom: 'hoi_gia' } });
    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[1]?.prompt).toContain('không phải JSON');
  });

  it('tells the flow when the answer never fits', async () => {
    engine.respond = () => Promise.resolve('{"nhom":""}');
    const step = await createStep({ result: JSON_RESULT });
    const request = await waitForStatus(handOver(step.id), 'returning', 'returned');
    expect(engine.requests).toHaveLength(2);
    expect(JSON.parse(request?.outcome_json ?? '')).toMatchObject({
      ok: false,
      error: { code: 'RESULT_INVALID' },
    });
  });

  it('tries a busy engine three times', async () => {
    engine.failWith = () => ({ code: 'ENGINE_UNAVAILABLE', message: 'quá tải', retryable: true });
    const step = await createStep();
    const runId = handOver(step.id);
    for (const [attempts, wait] of [
      [1, 30],
      [2, 120],
    ] as const) {
      const request = await waitFor(
        () => readRequest(runId),
        (state) => state?.status === 'received' && state.attempts === attempts,
        `attempt ${attempts}`,
      );
      expect(Date.parse(request?.run_after ?? '') - Date.now()).toBeLessThanOrEqual(wait * 1000);
      passTime(wait);
    }
    const request = await waitForStatus(runId, 'returning', 'returned');
    expect(engine.requests).toHaveLength(3);
    expect(JSON.parse(request?.outcome_json ?? '')).toMatchObject({
      ok: false,
      error: { code: 'ENGINE_UNAVAILABLE' },
    });
  });

  it('gives up at once when trying again cannot help', async () => {
    engine.failWith = () => ({
      code: 'ENGINE_AUTH_FAILED',
      message: 'hết phiên',
      retryable: false,
    });
    const step = await createStep();
    await waitForStatus(handOver(step.id), 'returning', 'returned');
    expect(engine.requests).toHaveLength(1);
  });

  it('waits for the quota of the engine to come back', async () => {
    usedPercent = 100;
    resetsAt = new Date(Date.now() + 3600_000).toISOString();
    engine.failWith = () =>
      usedPercent === 100 ? { code: 'RATE_LIMITED', message: 'hết', retryable: true } : null;
    const step = await createStep();
    const runId = handOver(step.id);
    const waiting = await waitFor(
      () => readRequest(runId),
      (request) => typeof request?.run_after === 'string',
      'a wait for the quota',
    );
    expect(waiting).toMatchObject({ status: 'received', attempts: 0 });
    expect(waiting?.problem).toContain('Chờ hạn mức');
    expect(Date.parse(waiting?.run_after ?? '')).toBe(Date.parse(resetsAt) + 60_000);
    usedPercent = 0;
    passTime(3660);
    await waitForStatus(runId, 'waiting_approval');
  });

  it('starts over after a restart', async () => {
    const step = await createStep();
    const runId = handOver(step.id);
    await waitForStatus(runId, 'waiting_approval');
    app.database.exec("UPDATE n8n_step_requests SET status = 'working', outcome_json = NULL");
    app.application.get(AnswerStepRequestsUseCase).onModuleInit();
    await waitForStatus(runId, 'waiting_approval');
    expect(engine.requests).toHaveLength(2);
  });
});
