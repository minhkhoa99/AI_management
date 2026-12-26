import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  type AgentDetail,
  agentDetailSchema,
  approvalListSchema,
  deliveryActionSchema,
  deliveryListSchema,
  type Department,
  departmentSchema,
  scheduleListSchema,
  scheduleSchema,
  SESSION_COOKIE_NAME,
  taskDetailSchema,
} from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentReport as report, ScriptedEngine, waitFor } from '../../test-support/scripted-engine';
import {
  startTestApplication,
  TEST_LISTEN_PORT,
  TEST_SESSION_TOKEN,
  type TestApplication,
} from '../../test-support/test-application';
import {
  DELIVERY_ACTION_REPOSITORY,
  type DeliveryActionRepository,
} from './domain/repositories/delivery.repository';
import { TaskOutboxGate } from '../orchestration/application/use-cases/task-outbox-gate';
import { CollectOutboxUseCase } from './application/use-cases/collect-outbox.use-case';
import { SendDeliveriesUseCase } from './application/use-cases/send-deliveries.use-case';

interface Item {
  email: string;
  noi_dung: string;
  cv?: string;
}

// Every turn commits through real git: slow while the full suite runs in parallel.
describe('deliveries', { timeout: 60_000 }, () => {
  let app: TestApplication;
  let engine: ScriptedEngine;
  let project: string;
  let department: Department;
  let agent: AgentDetail;
  let server: Server;
  let origin: string;
  let received: string[];
  let answerStatus: number;
  /** What the agent writes at each turn (the last one repeats). */
  let outbox: Array<Item[] | string>;

  beforeEach(async () => {
    project = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'aiteam-delivery-')));
    received = [];
    answerStatus = 200;
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += String(chunk)));
      request.on('end', () => {
        received.push(body);
        response
          .writeHead(answerStatus, { connection: 'close' })
          .end(request.headers.authorization);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    engine = new ScriptedEngine();
    outbox = [[{ email: 'hr@a.example', noi_dung: 'Chào A' }]];
    engine.respond = (request) => {
      const content = outbox.length > 1 ? outbox.shift() : outbox[0];
      const folder = path.join(request.workingDirectory, '.aiteam-outbox');
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        path.join(folder, 'items.json'),
        typeof content === 'string' ? content : JSON.stringify(content),
      );
      return Promise.resolve(report('done', 'xong'));
    };
    app = await startTestApplication(':memory:', { agentEngineOverride: engine });
    app.database.prepare('INSERT INTO allowed_directories (path) VALUES (?)').run(project);
    department = departmentSchema.parse(
      (await app.callApi('POST', '/api/departments', { name: 'Content', color: '#60A5FA' })).body,
    );
    agent = agentDetailSchema.parse(
      (
        await app.callApi('POST', `/api/departments/${department.id}/members`, {
          name: 'Viết Một',
          role: 'writer',
          provider: 'claude_code',
          reportsToPositionId: null,
        })
      ).body,
    );
    await setAccess('edit_workspace');
  });

  afterEach(async () => {
    await app.closeApplication();
    await new Promise((resolve) => server.close(resolve));
    rmSync(project, { recursive: true, force: true, maxRetries: 3 });
  });

  const setAccess = (accessLevel: string) =>
    app.callApi('PATCH', `/api/agents/${agent.id}/configuration`, {
      provider: agent.provider,
      accessLevel,
      networkAccess: false,
    });
  const actionBody = (overrides = {}) => ({
    name: 'Gửi HR',
    config: {
      kind: 'http',
      method: 'POST',
      url: `${origin}/gui`,
      headers: [{ name: 'Authorization', value: 'Bearer {{secret.token}}' }],
      body: { kind: 'json', template: '{"to":"{{email}}","text":"{{noi_dung}}"}' },
    },
    fields: [
      { name: 'email', kind: 'text', required: true, description: 'Email nhà tuyển dụng' },
      { name: 'noi_dung', kind: 'text', required: true },
      { name: 'cv', kind: 'file', required: false },
    ],
    dedupeFields: ['email'],
    secrets: [{ name: 'token', value: 'sieu-bi-mat-1234' }],
    ...overrides,
  });
  const createAction = async (overrides = {}) => {
    const response = await app.callApi('POST', '/api/delivery-actions', actionBody(overrides));
    expect(response.statusCode, JSON.stringify(response.body)).toBe(201);
    return deliveryActionSchema.parse(response.body);
  };
  const saveSchedule = (actionId: string, overrides = {}) =>
    app.callApi('POST', '/api/schedules', {
      timing: { kind: 'daily', time: '00:00' },
      reviewPolicy: 'unattended',
      delivery: { actionId, limit: 5 },
      task: {
        departmentId: department.id,
        title: 'Gửi CV',
        priority: 2,
        workflowId: null,
        workingDirectory: project,
      },
      ...overrides,
    });
  const createSchedule = async (actionId: string, overrides = {}) => {
    const response = await saveSchedule(actionId, overrides);
    expect(response.statusCode, JSON.stringify(response.body)).toBe(201);
    return scheduleSchema.parse(response.body);
  };
  const latestRun = async (scheduleId: string) => {
    const list = scheduleListSchema.parse((await app.callApi('GET', '/api/schedules')).body);
    return list.find((schedule) => schedule.id === scheduleId)?.runs[0];
  };
  const deliveriesOf = async (runId: string) =>
    deliveryListSchema.parse(
      (await app.callApi('GET', `/api/schedule-runs/${runId}/deliveries`)).body,
    );
  /** Starts a run and waits until its items look like `statuses`. */
  const runUntil = async (scheduleId: string, statuses: string[], kind = 'runs') => {
    const started = await app.callApi('POST', `/api/schedules/${scheduleId}/${kind}`);
    expect(started.statusCode, JSON.stringify(started.body)).toBe(201);
    const runId = (await latestRun(scheduleId))?.id ?? '';
    return waitForItems(runId, statuses);
  };
  const waitForItems = (runId: string, statuses: string[]) =>
    waitFor(
      () => deliveriesOf(runId),
      (items) => JSON.stringify(items.map((item) => item.status)) === JSON.stringify(statuses),
      `items to be ${statuses.join(', ')}`,
    );
  const waitForTask = (scheduleId: string, status: string) =>
    waitFor(
      () => latestRun(scheduleId),
      (scheduleRun) => scheduleRun?.task?.status === status,
      `task to be ${status}`,
    );

  it('sends once: repeats inside a run, between runs and between schedules are skipped', async () => {
    const action = await createAction();
    expect(JSON.stringify(action)).not.toContain('sieu-bi-mat');
    expect(action.secrets).toEqual([{ name: 'token', hint: '1234' }]);
    outbox = [
      [
        { email: 'hr@a.example', noi_dung: 'Chào A' },
        { email: ' HR@A.example ', noi_dung: 'Chào A lần nữa' },
        { email: 'hr@b.example', noi_dung: 'Chào B' },
        { email: 'hr@c.example', noi_dung: 'Chào C' },
      ],
    ];
    const first = await createSchedule(action.id, { delivery: { actionId: action.id, limit: 2 } });
    const items = await runUntil(first.id, ['sent', 'skipped', 'sent', 'skipped']);
    expect(received.map((body) => (JSON.parse(body) as { to: string }).to)).toEqual([
      'hr@a.example',
      'hr@b.example',
    ]);
    // The server echoed the token: it is stored and shown masked.
    expect(items[0]?.detail).toBe('HTTP 200: Bearer ••••');
    expect(JSON.stringify(items)).not.toContain('sieu-bi-mat');
    expect(items[1]?.detail).toContain('Trùng');
    expect(items[3]?.detail).toContain('giới hạn');
    expect((await latestRun(first.id))?.deliveryCounts).toEqual({ sent: 2, skipped: 2 });

    const second = await createSchedule(action.id);
    await runUntil(second.id, ['skipped', 'skipped', 'skipped', 'sent']);
    expect(received).toHaveLength(3);
    expect(engine.requests.at(-1)?.prompt).toContain('{"email":"hr@b.example"}');
  });

  it('shows exactly what will be sent before the final review, and sends nothing twice', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id, { reviewPolicy: 'final_review' });
    outbox = [
      [{ email: 'hr@a.example', noi_dung: 'Bản nháp' }],
      [{ email: 'hr@a.example', noi_dung: 'Bản sửa' }],
    ];
    const [draft] = await runUntil(schedule.id, ['draft']);
    await waitForTask(schedule.id, 'waiting_approval');
    expect(draft?.preview.find((line) => line.label === 'Thân JSON')?.text).toContain('Bản nháp');
    const decide = async (approved: boolean) => {
      const [approval] = await waitFor(
        async () =>
          approvalListSchema.parse(
            (await app.callApi('GET', '/api/approvals?status=pending')).body,
          ),
        (list) => list.length === 1,
        'the final review',
      );
      await app.callApi('POST', `/api/approvals/${approval?.id}/decision`, { approved, note: '' });
    };
    await decide(false);
    await decide(true);
    const runId = (await latestRun(schedule.id))?.id ?? '';
    await waitForItems(runId, ['sent']);
    expect(received).toEqual(['{"to":"hr@a.example","text":"Bản sửa"}']);

    // The history survives the task and the schedule.
    await app.callApi('DELETE', `/api/tasks/${(await latestRun(schedule.id))?.task?.id ?? ''}`);
    await app.callApi('DELETE', `/api/schedules/${schedule.id}`);
    const history = await app.callApi('GET', `/api/delivery-actions/${action.id}/deliveries`);
    expect(deliveryListSchema.parse(history.body)).toHaveLength(1);
  });

  it('keeps the action, its key and the schedule while content waits for approval', async () => {
    const action = await createAction();
    const other = await createAction();
    const schedule = await createSchedule(action.id, { reviewPolicy: 'final_review' });
    await runUntil(schedule.id, ['draft']);
    await waitForTask(schedule.id, 'waiting_approval');
    const changedKey = await app.callApi(
      'PUT',
      `/api/delivery-actions/${action.id}`,
      actionBody({ dedupeFields: ['noi_dung'], secrets: [{ name: 'token' }] }),
    );
    expect(changedKey.statusCode).toBe(409);
    expect((await app.callApi('DELETE', `/api/schedules/${schedule.id}`)).body).toMatchObject({
      error: { code: 'SCHEDULE_RUN_NOT_SENT' },
    });
    // The schedule uses another action by now; the waiting run still needs the old one.
    await app.callApi('PUT', `/api/schedules/${schedule.id}`, {
      timing: schedule.timing,
      reviewPolicy: 'final_review',
      delivery: { actionId: other.id, limit: 5 },
      task: schedule.task,
    });
    expect((await app.callApi('DELETE', `/api/delivery-actions/${action.id}`)).statusCode).toBe(
      409,
    );
  });

  it('never sends what lay in the outbox before the agent that writes it started', async () => {
    const action = await createAction();
    const folder = path.join(project, '.aiteam-outbox');
    mkdirSync(folder);
    writeFileSync(
      path.join(folder, 'items.json'),
      JSON.stringify([{ email: 'cu@a.example', noi_dung: 'Cũ' }]),
    );
    const git = (...gitArguments: string[]) =>
      execFileSync('git', ['-C', project, ...gitArguments], { windowsHide: true });
    git('init', '-q');
    git('add', '-A', '-f');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'cu');
    engine.respond = () => Promise.resolve(report('done', 'quên ghi file'));
    const schedule = await createSchedule(action.id);
    await app.callApi('POST', `/api/schedules/${schedule.id}/runs`);
    await waitForTask(schedule.id, 'failed');
    expect(received).toEqual([]);
  });

  it('honours a pause asked for while the content is being copied', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id);
    const outboxOfRuns = app.application.get(CollectOutboxUseCase);
    app.application.get(TaskOutboxGate, { strict: false }).connectOutbox({
      ownsTask: (taskId) => outboxOfRuns.ownsTask(taskId),
      describeInput: () => null,
      openOutbox: (taskId) => outboxOfRuns.openOutbox(taskId),
      describeOutbox: (taskId) => outboxOfRuns.describeOutbox(taskId),
      collectOutbox: async (input) => {
        const paused = await app.callApi('POST', `/api/tasks/${input.taskId}/pause`);
        expect(paused.statusCode, JSON.stringify(paused.body)).toBeLessThan(300);
        return outboxOfRuns.collectOutbox(input);
      },
    });
    await app.callApi('POST', `/api/schedules/${schedule.id}/runs`);
    await waitForTask(schedule.id, 'paused');
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await latestRun(schedule.id))?.task?.status).toBe('paused');
    expect(received).toEqual([]);
  });

  it('lets the agent correct its file twice, then fails the task', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id);
    outbox = ['không phải JSON', JSON.stringify([{ email: 'hr@a.example' }]), '[]'];
    await app.callApi('POST', `/api/schedules/${schedule.id}/runs`);
    await waitForTask(schedule.id, 'succeeded');
    expect(engine.requests[1]?.prompt).toContain('không phải JSON hợp lệ');
    expect(engine.requests[2]?.prompt).toContain('thiếu trường bắt buộc "noi_dung"');

    outbox = ['hỏng'];
    await app.callApi('POST', `/api/schedules/${schedule.id}/runs`);
    const failed = await waitForTask(schedule.id, 'failed');
    expect(engine.requests).toHaveLength(6);
    const detail = await app.callApi('GET', `/api/tasks/${failed?.task?.id ?? ''}`);
    expect(taskDetailSchema.parse(detail.body).statusNote).toContain('chưa hợp lệ');
    expect(received).toEqual([]);
  });

  it('never attaches a file from outside the worktree', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id);
    const outside = path.join(project, 'mat.txt');
    writeFileSync(outside, 'bí mật');
    const write = engine.respond;
    engine.respond = (request, signal) => {
      const folder = path.join(request.workingDirectory, '.aiteam-outbox');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'cv.pdf'), 'CV');
      // A junction needs no privilege on Windows.
      if (engine.requests.length === 2)
        symlinkSync(project, path.join(folder, 'lien-ket'), 'junction');
      return write(request, signal);
    };
    const withFile = (cv: string) => [{ email: 'hr@a.example', noi_dung: 'x', cv }];
    outbox = [
      withFile(outside),
      withFile('.aiteam-outbox/lien-ket/mat.txt'),
      withFile('.aiteam-outbox/cv.pdf'),
    ];
    const [item] = await runUntil(schedule.id, ['sent']);
    expect(engine.requests[1]?.prompt).toContain('ngoài thư mục');
    expect(engine.requests[2]?.prompt).toContain('ngoài thư mục');
    expect(item?.files).toEqual([{ field: 'cv', fileName: 'cv.pdf', size: 2 }]);
  });

  it('never sends a trial, which passes every step that waits for the user', async () => {
    const action = await createAction();
    const workflow = (
      await app.callApi('POST', `/api/departments/${department.id}/workflows`, {
        name: 'Có duyệt',
        source: { kind: 'blank' },
      })
    ).body as { id: string };
    const step = { onFail: 'stop', returnToStepIndex: null, maxRetries: 0, requiredOutput: '' };
    const saved = await app.callApi('PUT', `/api/workflows/${workflow.id}/steps`, {
      steps: [
        { ...step, name: 'Viết', ownerRole: 'writer', gate: 'user_approval' },
        { ...step, name: 'Chốt', ownerRole: 'user', gate: 'user_approval' },
      ],
    });
    expect(saved.statusCode, JSON.stringify(saved.body)).toBe(200);
    const schedule = await createSchedule(action.id, {
      reviewPolicy: 'final_review',
      task: {
        departmentId: department.id,
        title: 'Gửi CV',
        priority: 2,
        workflowId: workflow.id,
        workingDirectory: project,
      },
    });
    await runUntil(schedule.id, ['trial'], 'trials');
    const finished = await waitForTask(schedule.id, 'succeeded');
    expect(finished?.isTrial).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await waitForItems(finished?.id ?? '', ['trial'])).toHaveLength(1);
    expect(received).toEqual([]);
  });

  it('asks the user about an uncertain item, and retries only certain failures', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id);
    answerStatus = 500;
    const [uncertain] = await runUntil(schedule.id, ['unknown']);
    const resolve = (id: string | undefined, resolution: string) =>
      app.callApi('POST', `/api/deliveries/${id}/resolution`, { resolution });
    // Its key stays taken, so the next run does not send it either.
    await runUntil(schedule.id, ['skipped']);
    answerStatus = 200;
    expect((await resolve(uncertain?.id, 'send_again')).statusCode).toBe(200);
    await waitFor(
      () => received.length,
      (count) => count === 2,
      'the item to be sent again',
    );

    answerStatus = 429;
    outbox = [[{ email: 'hr@z.example', noi_dung: 'z' }]];
    const [waiting] = await runUntil(schedule.id, ['pending']);
    const retried = await waitFor(
      () => deliveriesOf(runIdOf(waiting?.id)),
      ([item]) => item?.retryAfter !== null && item?.attempts === 1,
      'the first attempt',
    );
    expect(Date.parse(retried[0]?.retryAfter ?? '')).toBeGreaterThan(Date.now() + 30_000);
    expect((await resolve(waiting?.id, 'send_again')).statusCode).toBe(409);
    // Four attempts in all, then it is given up and gives its key back.
    for (let attempt = 2; attempt <= 4; attempt += 1) {
      app.database
        .prepare("UPDATE deliveries SET retry_after = NULL WHERE status = 'pending'")
        .run();
      await waitFor(
        () => received.length,
        (count) => count === 2 + attempt,
        `attempt ${attempt}`,
      );
      await waitFor(
        () => deliveriesOf(runIdOf(waiting?.id)),
        ([item]) => item?.status !== 'sending',
        'the attempt to be recorded',
      );
    }
    expect((await deliveriesOf(runIdOf(waiting?.id)))[0]?.status).toBe('failed');
  });

  const runIdOf = (deliveryId: string | undefined) =>
    (
      app.database.prepare('SELECT run_id FROM deliveries WHERE id = ?').get(deliveryId ?? '') as {
        run_id: string;
      }
    ).run_id;

  it('does not send again what was being sent when the app stopped', async () => {
    const action = await createAction();
    const schedule = await createSchedule(action.id);
    const [item] = await runUntil(schedule.id, ['sent']);
    app.database
      .prepare("UPDATE deliveries SET status = 'sending' WHERE id = ?")
      .run(item?.id ?? '');
    app.application.get(SendDeliveriesUseCase).onModuleInit();
    const [interrupted] = await deliveriesOf((await latestRun(schedule.id))?.id ?? '');
    expect(interrupted).toMatchObject({ status: 'unknown' });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(received).toHaveLength(1);
  });

  it('protects secrets, the duplicate key and actions in use', async () => {
    const action = await createAction();
    const update = (overrides: object) =>
      app.callApi('PUT', `/api/delivery-actions/${action.id}`, actionBody(overrides));
    const keep = { secrets: [{ name: 'token' }] };
    expect((await update(keep)).statusCode).toBe(200);
    const moved = { ...actionBody().config, url: 'https://evil.example/gui' };
    expect((await update({ ...keep, config: moved })).statusCode).toBe(400);

    const schedule = await createSchedule(action.id);
    expect((await app.callApi('DELETE', `/api/delivery-actions/${action.id}`)).statusCode).toBe(
      409,
    );
    await runUntil(schedule.id, ['sent']);
    expect((await update({ ...keep, dedupeFields: [] })).statusCode).toBe(409);
    await app.callApi('DELETE', `/api/schedules/${schedule.id}`);
    expect((await app.callApi('DELETE', `/api/delivery-actions/${action.id}`)).statusCode).toBe(
      204,
    );
    expect((await saveSchedule(action.id)).statusCode).toBe(404);

    await setAccess('read_only');
    const other = await createAction();
    expect((await saveSchedule(other.id)).body).toMatchObject({
      error: { code: 'SCHEDULE_AGENT_CANNOT_WRITE' },
    });
  });

  it('keeps the YouTube sign-in hidden and drops it with another Google client', async () => {
    const youtube = (clientId: string, secrets: object[]) => ({
      name: 'Kênh',
      config: {
        kind: 'youtube',
        clientId: `${clientId}.apps.googleusercontent.com`,
        videoField: 'video',
        title: '{{tieu_de}}',
        description: '',
        tags: '',
        privacyStatus: 'private',
        containsSyntheticMedia: true,
        madeForKids: false,
      },
      fields: [
        { name: 'video', kind: 'file', required: true },
        { name: 'tieu_de', kind: 'text', required: true },
      ],
      dedupeFields: ['tieu_de'],
      secrets,
    });
    const typed = [{ name: 'client_secret', value: 'google-secret' }];
    const created = deliveryActionSchema.parse(
      (await app.callApi('POST', '/api/delivery-actions', youtube('a', typed))).body,
    );
    expect(created.accountLabel).toBeNull();
    const started = await app.callApi('POST', `/api/delivery-actions/${created.id}/connection`);
    expect((started.body as { signInUrl: string }).signInUrl).toContain('accounts.google.com');

    const repository = app.application.get<DeliveryActionRepository>(DELIVERY_ACTION_REPOSITORY);
    const action = repository.findAction(created.id);
    action?.connectAccount('a.apps.googleusercontent.com', 'MA-HOA', 'Kênh A');
    if (action !== undefined) repository.updateAction(action);
    const save = (clientId: string, secrets: object[]) =>
      app.callApi('PUT', `/api/delivery-actions/${created.id}`, youtube(clientId, secrets));
    const kept = await save('a', [{ name: 'client_secret' }]);
    expect(kept.body).toMatchObject({ accountLabel: 'Kênh A' });
    expect(JSON.stringify(kept.body)).not.toMatch(/refresh_token|MA-HOA/);
    expect((await save('b', [{ name: 'client_secret' }])).statusCode).toBe(400);
    expect((await save('b', typed)).body).toMatchObject({ accountLabel: null });
    expect(repository.findAction(created.id)?.toState().secrets).toHaveLength(1);

    const write = engine.respond;
    engine.respond = (request, signal) => {
      const outboxFolder = path.join(request.workingDirectory, '.aiteam-outbox');
      mkdirSync(outboxFolder, { recursive: true });
      writeFileSync(path.join(outboxFolder, 'v.mp4'), '0123456789');
      return write(request, signal);
    };
    outbox = [JSON.stringify([{ video: '.aiteam-outbox/v.mp4', tieu_de: 'Tin' }])];
    const schedule = await createSchedule(created.id);
    const [item] = await runUntil(schedule.id, ['trial'], 'trials');
    const part = await app.application.inject({
      method: 'GET',
      url: `/api/deliveries/${item?.id}/files/video`,
      headers: {
        host: `127.0.0.1:${TEST_LISTEN_PORT}`,
        cookie: `${SESSION_COOKIE_NAME}=${TEST_SESSION_TOKEN}`,
        range: 'bytes=2-4',
      },
    });
    expect([part.statusCode, part.body]).toEqual([206, '234']);
    expect(part.headers['content-range']).toBe('bytes 2-4/10');
    expect(part.headers['content-type']).toBe('video/mp4');
  });
});
