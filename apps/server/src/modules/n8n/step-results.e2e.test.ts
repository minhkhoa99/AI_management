/* eslint-disable id-denylist -- `data` is a field name flows on n8n read */
import { inspect } from 'node:util';
import { n8nStepRequestListSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { N8nHarness } from '../../test-support/n8n-harness';
import { N8N_GATEWAY, type N8nGateway } from './application/ports/n8n-gateway.port';

describe('returning results to n8n', { timeout: 60_000 }, () => {
  let harness: N8nHarness;
  const attemptsOf = (runId: string) =>
    harness.n8n.requests.filter(({ path: called }) => called === `/webhook-waiting/${runId}`);

  beforeEach(async () => {
    harness = await N8nHarness.start();
  });

  afterEach(async () => {
    await harness.close();
  });

  it('gives the flow the answer, without the API key', async () => {
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    const runId = harness.handOver(step.id);
    const request = await harness.waitForStatus(runId, 'returned');
    expect(request).toMatchObject({
      input: 'Email',
      result: { text: 'Hỏi giá', data: null },
      problem: null,
      task: null,
    });
    expect(harness.n8n.answers).toEqual([
      expect.objectContaining({ runId, body: { ok: true, text: 'Hỏi giá', data: null } }),
    ]);
    expect(attemptsOf(runId)[0]?.apiKey).toBeUndefined();
  });

  it('answers each round of a loop with its own result', async () => {
    harness.engine.respond = ({ prompt }) =>
      Promise.resolve(`Trả lời ${/<aiteam-input>\n(.*)\n/.exec(prompt)?.[1]}`);
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    const runId = harness.handOver(step.id, 'một', 'hai', 'ba');
    for (const count of [1, 2, 3]) {
      await vi.waitFor(() => {
        harness.workOnce();
        expect(harness.n8n.answers).toHaveLength(count);
      });
      harness.passTime(10);
    }
    expect(
      harness.n8n.answers.map(({ round, body }) => [round, (body as { text: string }).text]),
    ).toEqual([
      [0, 'Trả lời một'],
      [1, 'Trả lời hai'],
      [2, 'Trả lời ba'],
    ]);
    await harness.waitForStatus(runId, 'returned');
    expect(harness.engine.requests).toHaveLength(3);
  });

  it('gives two waits with one address their own result', async () => {
    harness.engine.respond = ({ prompt }) =>
      Promise.resolve(prompt.includes('Việc A') ? 'kết quả A' : 'kết quả B');
    const first = await harness.createStep({ instructions: 'Việc A', reviewPolicy: 'unattended' });
    const second = await harness.createStep({ instructions: 'Việc B', reviewPolicy: 'unattended' });
    const runId = harness.nextRunId();
    harness.startRun(runId, [
      { node: 'Chờ A', items: [harness.n8n.handOver(runId, first.id, 'x')] },
      { node: 'Chờ B', items: [harness.n8n.handOver(runId, second.id, 'x')] },
    ]);
    await vi.waitFor(() => {
      harness.workOnce();
      expect(harness.n8n.answers).toHaveLength(1);
    });
    harness.passTime(10);
    await vi.waitFor(() => {
      harness.workOnce();
      expect(harness.n8n.answers).toHaveLength(2);
    });
    expect(
      harness.n8n.answers.map(({ node, body }) => [node, (body as { text: string }).text]),
    ).toEqual([
      ['Chờ A', 'kết quả A'],
      ['Chờ B', 'kết quả B'],
    ]);
  });

  it('sends again only while the run still waits at the same place', async () => {
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    const runId = harness.nextRunId();
    let answers = 0;
    harness.n8n.respondWith('POST', `/webhook-waiting/${runId}`, () => {
      answers += 1;
      return { status: 500 };
    });
    harness.startRun(runId, [{ items: [harness.n8n.handOver(runId, step.id, 'x')] }]);
    const failing = await harness.waitForRequest(
      runId,
      ({ status, problem }) => status === 'returning' && problem !== null,
      'a failed return',
    );
    expect(failing.problem).toContain('n8n');
    expect(answers).toBe(1);
    harness.passTime(10);
    await vi.waitFor(() => {
      harness.workOnce();
      expect(answers).toBe(2);
    });
    // The second one arrived after all: the run went on.
    harness.n8n.stopRun(runId);
    harness.passTime(20);
    await harness.waitForStatus(runId, 'returned');
    expect(answers).toBe(2);
  });

  it('writes down that it sends before the network is touched', async () => {
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    let storedWhenAsked: unknown;
    harness.n8n.respondWith('POST', '/webhook-waiting/r1', () => {
      storedWhenAsked = harness.app.database
        .prepare('SELECT status, sent_at IS NOT NULL AS was_sent FROM n8n_step_requests')
        .get();
      return { status: 500 };
    });
    harness.handOver(step.id);
    await vi.waitFor(() => {
      harness.workOnce();
      expect(storedWhenAsked).toEqual({ status: 'returning', was_sent: 1 });
    });
  });

  it('does not send twice when aiteam stopped right after sending', async () => {
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    const runId = harness.handOver(step.id, 'một', 'hai');
    await harness.waitForStatus(runId, 'returned');
    // What the disk holds when aiteam stops before "returned" is written. The run already waits
    // for its next round, at the same address.
    harness.app.database.exec("UPDATE n8n_step_requests SET status = 'returning'");
    await harness.waitForStatus(runId, 'returned');
    expect(harness.n8n.answers).toHaveLength(1);
    harness.passTime(10);
    await vi.waitFor(async () => {
      harness.workOnce();
      expect(await harness.listRequests()).toMatchObject([
        { status: 'returned' },
        { status: 'returned' },
      ]);
    });
    expect(harness.n8n.answers.map(({ round }) => round)).toEqual([0, 1]);
    expect(harness.engine.requests).toHaveLength(2);
  });

  it('gives up when the run was stopped before anything was sent', async () => {
    const step = await harness.createStep();
    const runId = harness.handOver(step.id);
    const { id } = await harness.waitForStatus(runId, 'waiting_approval');
    harness.n8n.stopRun(runId);
    expect((await harness.decide(id, 'approve')).statusCode).toBe(204);
    const request = await harness.waitForStatus(runId, 'abandoned');
    expect(request.problem).toContain('không còn chờ');
    expect(harness.n8n.answers).toEqual([]);
  });

  it('refuses a result over 1 MB', async () => {
    harness.engine.respond = () => Promise.resolve('x'.repeat(1_048_577));
    const step = await harness.createStep({ reviewPolicy: 'unattended' });
    await harness.waitForStatus(harness.handOver(step.id), 'returned');
    expect(harness.n8n.answers[0]?.body).toMatchObject({
      ok: false,
      error: { code: 'RESULT_TOO_LARGE' },
    });
  });

  it('never shows or stores the address in the clear', async () => {
    const step = await harness.createStep();
    const runId = harness.handOver(step.id);
    await harness.waitForStatus(runId, 'waiting_approval');
    expect(inspect(await harness.listRequests(), { depth: 9 })).not.toContain('chu-ky-bi-mat');
    const stored = harness.app.database.prepare('SELECT * FROM n8n_step_requests').all();
    expect(inspect(stored, { depth: 9 })).not.toContain('chu-ky-bi-mat');
    expect(inspect(stored)).not.toContain('webhook-waiting');
  });

  describe('decisions of the user', () => {
    it('lists what waits for them', async () => {
      const step = await harness.createStep();
      await harness.waitForStatus(harness.handOver(step.id), 'waiting_approval');
      const listed = await harness.app.callApi(
        'GET',
        '/api/n8n/step-requests?status=waiting_approval',
      );
      expect(n8nStepRequestListSchema.parse(listed.body)).toEqual([
        expect.objectContaining({ stepName: 'Phân loại', connectionId: harness.connectionId }),
      ]);
      expect((await harness.app.callApi('GET', '/api/n8n/step-requests')).statusCode).toBe(400);
      const listOpen = async () =>
        n8nStepRequestListSchema.parse(
          (
            await harness.app.callApi(
              'GET',
              `/api/n8n/step-requests?connectionId=${harness.connectionId}`,
            )
          ).body,
        );
      const [open] = await listOpen();
      expect(open?.status).toBe('waiting_approval');
      await harness.decide(open?.id ?? '', 'skip');
      await harness.waitForStatus('r1', 'returned');
      expect(await listOpen()).toEqual([]);
    });

    it('returns an approved result, and only once', async () => {
      const step = await harness.createStep();
      const runId = harness.handOver(step.id);
      const { id } = await harness.waitForStatus(runId, 'waiting_approval');
      expect(harness.n8n.answers).toEqual([]);
      expect((await harness.decide(id, 'approve')).statusCode).toBe(204);
      await harness.waitForStatus(runId, 'returned');
      expect(await harness.decide(id, 'approve')).toMatchObject({
        statusCode: 409,
        body: { error: { code: 'N8N_REQUEST_DECIDED' } },
      });
      expect(harness.n8n.answers).toHaveLength(1);
      expect((await harness.decide('mat', 'approve')).statusCode).toBe(404);
    });

    it('sends work back with what to change', async () => {
      const step = await harness.createStep({ dailyLimit: 1 });
      const runId = harness.handOver(step.id);
      const { id } = await harness.waitForStatus(runId, 'waiting_approval');
      harness.engine.respond = () => Promise.resolve('Bản mới');
      expect((await harness.decide(id, 'redo', 'Ngắn hơn')).statusCode).toBe(204);
      const again = await harness.waitForStatus(runId, 'waiting_approval');
      expect(again.result?.text).toBe('Bản mới');
      const prompt = harness.engine.requests[1]?.prompt;
      expect(prompt).toContain('Ngắn hơn');
      expect(prompt).toContain('Hỏi giá');
    });

    it('lets the flow go on without a result', async () => {
      const step = await harness.createStep();
      const runId = harness.handOver(step.id);
      const { id } = await harness.waitForStatus(runId, 'waiting_approval');
      await harness.decide(id, 'skip');
      const request = await harness.waitForStatus(runId, 'returned');
      expect(request).toMatchObject({ result: null, problem: expect.any(String) as string });
      expect(harness.n8n.answers[0]?.body).toMatchObject({
        ok: false,
        error: { code: 'REJECTED' },
      });
    });

    it('forgets a result n8n never takes', async () => {
      const step = await harness.createStep({ reviewPolicy: 'unattended' });
      harness.n8n.respondWith('POST', '/webhook-waiting/r1', () => 'drop');
      const runId = harness.handOver(step.id);
      const { id } = await harness.waitForRequest(
        runId,
        ({ status, problem }) => status === 'returning' && problem !== null,
        'a failed return',
      );
      expect((await harness.decide(id, 'redo', 'x')).statusCode).toBe(409);
      expect((await harness.decide(id, 'skip')).statusCode).toBe(204);
      const skipped = await harness.waitForStatus(runId, 'abandoned');
      // It was sent and never confirmed: the flow may have it.
      expect(skipped.problem).toContain('có thể đã nhận');
    });

    it('cannot take back a result that is on its way', async () => {
      const step = await harness.createStep();
      const runId = harness.handOver(step.id);
      const { id } = await harness.waitForStatus(runId, 'waiting_approval');
      await harness.decide(id, 'approve');
      let release = (): void => undefined;
      const gateway = harness.app.application.get<N8nGateway>(N8N_GATEWAY);
      const sending = vi
        .spyOn(gateway, 'resumeRun')
        .mockImplementation(() => new Promise((resolve) => (release = () => resolve('accepted'))));
      harness.workOnce();
      await vi.waitFor(() => expect(sending).toHaveBeenCalled());
      expect(await harness.decide(id, 'skip')).toMatchObject({
        statusCode: 409,
        body: { error: { code: 'N8N_RESULT_SENDING' } },
      });
      release();
      await harness.waitForStatus(runId, 'returned');
    });
  });
});
