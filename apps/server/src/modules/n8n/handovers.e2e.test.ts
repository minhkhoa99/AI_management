/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
import { inspect } from 'node:util';
import { n8nConnectionSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeN8n, startFakeN8n } from '../../test-support/fake-n8n';
import { startTestApplication, type TestApplication } from '../../test-support/test-application';
import { APP_LOGGER, type AppLogger } from '../../shared/logging/app-logger';
import { LiveUpdateHub } from '../../shared/events/live-update-hub';
import { ScheduleTasksUseCase } from '../orchestration/application/use-cases/schedule-tasks.use-case';
import { ReceiveHandoversUseCase } from './application/use-cases/receive-handovers.use-case';

const EXECUTIONS = '/api/v1/executions';

/** The scheduler is off here: each test decides when aiteam asks n8n. */
describe('receiving work from n8n', () => {
  let app: TestApplication;
  let n8n: FakeN8n;
  let connectionId: string;

  const connect = async (server: FakeN8n) => {
    const saved = await app.callApi('POST', '/api/n8n/connections', {
      name: 'n8n',
      baseUrl: server.baseUrl,
      apiKey: server.apiKey,
    });
    return n8nConnectionSchema.parse(saved.body).id;
  };
  const allowFlow = (id: string, flowId: string) =>
    app.database
      .prepare('INSERT INTO n8n_flow_permissions (connection_id, flow_id) VALUES (?, ?)')
      .run(id, flowId);
  const listRequests = () =>
    app.database
      .prepare(
        'SELECT execution_id, wait_round, step_id, step_name, status, input_text, problem, outcome_json, resume_url_encrypted FROM n8n_step_requests ORDER BY rowid',
      )
      .all() as Array<Record<string, string | number | null>>;
  const receive = () => app.application.get(ReceiveHandoversUseCase).receiveHandovers();
  const listCount = (server = n8n) =>
    server.requests.filter(({ path }) => path === EXECUTIONS).length;
  const readCount = () =>
    n8n.requests.filter(({ path }) => path.startsWith(`${EXECUTIONS}/`)).length;
  const receiveAfter = async (seconds: number) => {
    vi.setSystemTime(Date.now() + seconds * 1000);
    await receive();
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    n8n = await startFakeN8n();
    app = await startTestApplication();
    connectionId = await connect(n8n);
    allowFlow(connectionId, 'flow');
    app.database.exec(`
      INSERT INTO n8n_steps (id, name, instructions, result_json, review_policy, daily_limit, runner_json)
        VALUES ('buoc', 'Phân loại', 'I', '{"kind":"text"}', 'unattended', 20, '{"kind":"answer","provider":"claude_code"}');
    `);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.closeApplication();
    await n8n.close();
  });

  it('writes one request per wait, however often it asks', async () => {
    n8n.startRun('7', 'flow', [{ items: [n8n.handOver('7', 'buoc', 'Email')] }]);
    await receiveAfter(0);
    await receiveAfter(10);
    expect(listRequests()).toEqual([
      expect.objectContaining({
        execution_id: '7',
        wait_round: 0,
        step_id: 'buoc',
        step_name: 'Phân loại',
        status: 'received',
        input_text: 'Email',
        problem: null,
      }),
    ]);
    // The run is not read again while its work is open.
    expect(readCount()).toBe(1);
  });

  it('announces a wait only the first time, also after a restart', async () => {
    n8n.startRun('7', 'flow', [{ items: [n8n.handOver('7', 'mat', 'x')] }]);
    await receiveAfter(0);
    app.database.exec("UPDATE n8n_step_requests SET status = 'returned'");
    const published = vi.spyOn(app.application.get(LiveUpdateHub), 'publishLiveUpdate');
    const logged = vi.spyOn(app.application.get<AppLogger>(APP_LOGGER), 'info');
    // A new process knows nothing about the waits it read before.
    Reflect.set(app.application.get(ReceiveHandoversUseCase), 'knownWaits', new Map());
    await receiveAfter(10);
    expect(readCount()).toBe(2);
    expect(published).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it('keeps the address of the waiting run secret', async () => {
    n8n.startRun('7', 'flow', [{ items: [n8n.handOver('7', 'buoc', 'Email')] }]);
    await receiveAfter(0);
    expect(inspect(listRequests())).not.toContain('signature');
    expect(listRequests()[0]?.resume_url_encrypted).toEqual(expect.any(String));
  });

  it('asks only about flows that may hand over work', async () => {
    n8n.startRun('8', 'other', [{ items: [n8n.handOver('8', 'buoc', 'x')] }]);
    await receiveAfter(0);
    expect(listRequests()).toEqual([]);
    expect(n8n.requests.map(({ query }) => query.get('workflowId'))).toEqual(['flow']);
  });

  it("reads a wait of the user's own once", async () => {
    n8n.startRun('7', 'flow', [{ items: [{ body: {} }] }]);
    await receiveAfter(0);
    await receiveAfter(10);
    expect(readCount()).toBe(1);
    expect(listRequests()).toEqual([]);
  });

  it('answers a flow that names an unknown step', async () => {
    n8n.startRun('7', 'flow', [{ items: [n8n.handOver('7', 'mat', 'x')] }]);
    await receiveAfter(0);
    const [request] = listRequests();
    expect(request).toMatchObject({ step_id: null, status: 'returning' });
    expect(JSON.parse(String(request?.outcome_json))).toMatchObject({
      ok: false,
      error: { code: 'STEP_NOT_FOUND' },
    });
  });

  it('shows a flow it cannot answer, without its address', async () => {
    n8n.startRun('7', 'flow', [
      {
        items: [
          {
            aiteam: { version: 1, stepId: 'buoc' },
            resumeUrl: 'http://sai/webhook-waiting/7?signature=x',
          },
        ],
      },
    ]);
    await receiveAfter(0);
    const [request] = listRequests();
    expect(request).toMatchObject({ status: 'abandoned', resume_url_encrypted: null });
    expect(request?.problem).toContain('WEBHOOK_URL');
    expect(inspect(request)).not.toContain('signature');
  });

  it('shows a run it cannot read and still takes the others', async () => {
    n8n.startRun('7', 'flow', [{ items: [n8n.handOver('7', 'buoc', 'x')] }]);
    n8n.startRun('8', 'flow', [{ items: [n8n.handOver('8', 'buoc', 'y')] }]);
    n8n.respondWith('GET', `${EXECUTIONS}/7`, () => ({ status: 200, body: '<html>' }));
    await receiveAfter(0);
    expect(listRequests().map(({ execution_id, status }) => [execution_id, status])).toEqual([
      ['7', 'abandoned'],
      ['8', 'received'],
    ]);
    expect(listRequests()[0]?.outcome_json).toContain('RUN_UNREADABLE');
    // The same run stops again, somewhere aiteam cannot read either.
    n8n.respondWith('GET', EXECUTIONS, () => ({
      status: 200,
      body: { data: [{ id: '7', stoppedAt: 'lần sau' }], nextCursor: null },
    }));
    await receiveAfter(10);
    expect(listRequests().filter(({ execution_id }) => execution_id === '7')).toHaveLength(2);
  });

  it('goes on with other runs and flows when n8n fails on one run, and tries it again less often', async () => {
    allowFlow(connectionId, 'khac');
    let isBroken = true;
    let brokenReads = 0;
    n8n.startRun('1', 'flow', [{ items: [n8n.handOver('1', 'buoc', 'Hỏng')] }]);
    n8n.startRun('2', 'flow', [{ items: [n8n.handOver('2', 'buoc', 'Sau')] }]);
    n8n.startRun('3', 'khac', [{ items: [n8n.handOver('3', 'buoc', 'Luồng khác')] }]);
    n8n.respondWith('GET', `${EXECUTIONS}/1`, () => {
      brokenReads += 1;
      return isBroken
        ? { status: 500, body: { message: 'boom' } }
        : {
            status: 200,
            body: { id: '1', workflowId: 'flow', status: 'success' },
          };
    });
    await receiveAfter(0);
    expect(listRequests().map(({ input_text }) => input_text)).toEqual(['Sau', 'Luồng khác']);
    // After 10, 20 and 40 more seconds.
    for (let second = 0; second < 70; second += 10) await receiveAfter(10);
    expect(brokenReads).toBe(4);
    // The server itself is still asked every 10 seconds.
    expect(listCount()).toBe(16);
    isBroken = false;
    await receiveAfter(80);
    expect(brokenReads).toBe(5);
  });

  it('takes the oldest runs first, a few at a time', async () => {
    for (let index = 0; index < 60; index += 1) {
      n8n.startRun(`${index}`, 'flow', [{ items: [n8n.handOver(`${index}`, 'buoc', index)] }]);
    }
    await receiveAfter(0);
    const first = listRequests();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(20);
    expect(first[0]?.execution_id).toBe('0');
    await receiveAfter(10);
    expect(listRequests().length).toBe(first.length * 2);
  });

  it('asks a failing server less and less, up to every 5 minutes', async () => {
    n8n.respondWith('GET', EXECUTIONS, () => ({ status: 500 }));
    await receiveAfter(0);
    for (const wait of [20, 40, 80, 160, 300, 300]) {
      const before = listCount();
      vi.setSystemTime(Date.now() + (wait - 1) * 1000);
      await receive();
      expect(listCount(), `before ${wait} s`).toBe(before);
      await receiveAfter(1);
      expect(listCount(), `after ${wait} s`).toBe(before + 1);
    }
  });

  it('does not let a silent server hold up another one or the scheduler', async () => {
    const other = await startFakeN8n();
    try {
      let answer = () => {};
      const silent = new Promise<void>((resolve) => (answer = resolve));
      n8n.delayAnswers(silent);
      allowFlow(await connect(other), 'flow');
      other.startRun('9', 'flow', [{ items: [other.handOver('9', 'buoc', 'y')] }]);
      const firstPass = receive();
      await vi.waitFor(() => expect(listRequests()).toHaveLength(1));
      await app.application.get(ScheduleTasksUseCase).scheduleQueuedTasks();
      vi.setSystemTime(Date.now() + 60_000);
      await Promise.all([receive(), receive()]);
      expect(listCount(other)).toBe(2);
      expect(listCount()).toBe(1);
      answer();
      await firstPass;
    } finally {
      await other.close();
    }
  });
});
