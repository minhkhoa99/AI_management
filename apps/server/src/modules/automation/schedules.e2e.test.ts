import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  type AgentDetail,
  agentDetailSchema,
  approvalListSchema,
  type Department,
  departmentSchema,
  type Schedule,
  scheduleListSchema,
  scheduleSchema,
  taskDetailSchema,
} from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  agentReport as report,
  ScriptedEngine,
  untilAborted,
  waitFor,
} from '../../test-support/scripted-engine';
import { startTestApplication, type TestApplication } from '../../test-support/test-application';
import { KEPT_TASK_WORKSPACES } from '../orchestration/application/use-cases/old-task-workspaces';

const DAY_MS = 86_400_000;
/** Local "HH:mm" of a moment. */
const timeOfDay = (moment: Date) => moment.toTimeString().slice(0, 5);

// Every turn commits through real git: slow while the full suite runs in parallel.
describe('schedules', { timeout: 60_000 }, () => {
  let app: TestApplication;
  let engine: ScriptedEngine;
  let project: string;
  let department: Department;
  let agent: AgentDetail;

  beforeEach(async () => {
    project = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'aiteam-schedule-')));
    engine = new ScriptedEngine();
    app = await startTestApplication(':memory:', { agentEngineOverride: engine });
    app.database.prepare('INSERT INTO allowed_directories (path) VALUES (?)').run(project);
    department = departmentSchema.parse(
      (await app.callApi('POST', '/api/departments', { name: 'Dev', color: '#60A5FA' })).body,
    );
    agent = agentDetailSchema.parse(
      (
        await app.callApi('POST', `/api/departments/${department.id}/members`, {
          name: 'Dev Một',
          role: 'dev',
          provider: 'claude_code',
          reportsToPositionId: null,
        })
      ).body,
    );
    await app.callApi('PATCH', `/api/agents/${agent.id}/configuration`, {
      provider: agent.provider,
      accessLevel: 'edit_workspace',
      networkAccess: false,
    });
  });

  afterEach(async () => {
    await app.closeApplication();
    rmSync(project, { recursive: true, force: true, maxRetries: 3 });
  });

  const requestBody = (overrides: Record<string, unknown> = {}, task = {}) => ({
    timing: { kind: 'daily', time: timeOfDay(new Date(Date.now() - 3_600_000)) },
    reviewPolicy: 'unattended',
    task: {
      departmentId: department.id,
      title: 'Quét lỗi',
      priority: 2,
      workflowId: null,
      workingDirectory: project,
      ...task,
    },
    ...overrides,
  });
  const createSchedule = async (overrides: Record<string, unknown> = {}, task = {}) => {
    const response = await app.callApi('POST', '/api/schedules', requestBody(overrides, task));
    expect(response.statusCode, JSON.stringify(response.body)).toBe(201);
    return scheduleSchema.parse(response.body);
  };
  const readSchedule = async (scheduleId: string): Promise<Schedule> => {
    const list = scheduleListSchema.parse((await app.callApi('GET', '/api/schedules')).body);
    const found = list.find((schedule) => schedule.id === scheduleId);
    if (found === undefined) throw new Error('schedule not listed');
    return found;
  };
  const makeDue = (scheduleId: string, dueAt: Date) =>
    app.database
      .prepare('UPDATE schedules SET next_due_at = ? WHERE id = ?')
      .run(dueAt.toISOString(), scheduleId);
  const waitForRun = (scheduleId: string, status: string, runCount = 1) =>
    waitFor(
      () => readSchedule(scheduleId),
      (schedule) => schedule.runs.length === runCount && schedule.runs[0]?.task?.status === status,
      `run ${runCount} to be ${status}`,
    );
  const readTask = async (taskId: string) =>
    taskDetailSchema.parse((await app.callApi('GET', `/api/tasks/${taskId}`)).body);
  const pendingApprovals = async () =>
    approvalListSchema.parse((await app.callApi('GET', '/api/approvals?status=pending')).body);
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('runs on time and plans the next occurrence', async () => {
    const due = new Date(Date.now() - 60_000);
    due.setSeconds(0, 0);
    const created = await createSchedule({ timing: { kind: 'daily', time: timeOfDay(due) } });
    expect(created.runs).toEqual([]);
    expect(Date.parse(created.nextDueAt ?? '')).toBeGreaterThan(Date.now());
    makeDue(created.id, due);

    const ran = await waitForRun(created.id, 'succeeded');
    expect(ran.runs[0]).toMatchObject({ trigger: 'scheduled', dueAt: due.toISOString() });
    expect(ran.nextDueAt).toBe(created.nextDueAt);
    expect(ran.hasUnfinishedRun).toBe(false);
  });

  it('catches up once after several missed days, with the latest occurrence', async () => {
    const created = await createSchedule();
    makeDue(created.id, new Date(Date.parse(created.nextDueAt ?? '') - 4 * DAY_MS));

    const ran = await waitForRun(created.id, 'succeeded');
    expect(ran.runs[0]?.trigger).toBe('catch_up');
    expect(Date.now() - Date.parse(ran.runs[0]?.dueAt ?? '')).toBeLessThan(DAY_MS);
    await pause(1_500);
    expect((await readSchedule(created.id)).runs).toHaveLength(1);
  });

  it('does not catch up what was missed while off', async () => {
    const created = await createSchedule();
    const toggle = (enabled: boolean) =>
      app.callApi('PATCH', `/api/schedules/${created.id}/enabled`, { enabled });
    expect(scheduleSchema.parse((await toggle(false)).body).nextDueAt).toBeNull();
    expect(scheduleSchema.parse((await toggle(true)).body).nextDueAt).toBe(created.nextDueAt);
  });

  it('waits for the unfinished run, then runs the waiting occurrence', async () => {
    engine.respond = (_request, signal) => untilAborted(signal);
    const created = await createSchedule();
    const runNow = () => app.callApi('POST', `/api/schedules/${created.id}/runs`);
    expect((await runNow()).statusCode).toBe(201);
    const running = await waitForRun(created.id, 'running');
    expect(running.runs[0]?.trigger).toBe('manual');
    expect(running.nextDueAt).toBe(created.nextDueAt);
    expect((await runNow()).statusCode).toBe(409);

    makeDue(created.id, new Date(Date.now() - DAY_MS));
    await pause(1_500);
    expect((await readSchedule(created.id)).runs).toHaveLength(1);

    // The finished (here: deleted) run no longer blocks; its line stays in the history.
    engine.respond = () => Promise.resolve(report('done', 'xong'));
    await app.callApi('DELETE', `/api/tasks/${running.runs[0]?.task?.id ?? ''}`);
    const next = await waitForRun(created.id, 'succeeded', 2);
    expect(next.runs[1]?.task).toBeNull();
  });

  it('creates one task when "Chạy ngay" is pressed twice at once', async () => {
    engine.respond = (_request, signal) => untilAborted(signal);
    const created = await createSchedule();
    const runNow = () => app.callApi('POST', `/api/schedules/${created.id}/runs`);
    const statuses = (await Promise.all([runNow(), runNow()])).map((one) => one.statusCode);
    expect(statuses.sort()).toEqual([201, 409]);
    expect(app.database.prepare('SELECT COUNT(*) AS n FROM tasks').get()).toEqual({ n: 1 });
  });

  it('asks for a final review; a rejection sends the work back with the note', async () => {
    const created = await createSchedule({ reviewPolicy: 'final_review' });
    await app.callApi('POST', `/api/schedules/${created.id}/runs`);
    await waitForRun(created.id, 'waiting_approval');
    const [first] = await pendingApprovals();
    expect(first).toMatchObject({ kind: 'final_review', request: 'xong', agentName: 'Dev Một' });

    await app.callApi('POST', `/api/approvals/${first?.id}/decision`, {
      approved: false,
      note: 'Thiếu test',
    });
    const [second] = await waitFor(
      pendingApprovals,
      (approvals) => approvals.length === 1 && approvals[0]?.id !== first?.id,
      'second review',
    );
    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[1]?.prompt).toContain('Thiếu test');

    await app.callApi('POST', `/api/approvals/${second?.id}/decision`, {
      approved: true,
      note: '',
    });
    await waitForRun(created.id, 'succeeded');
  });

  it('never approves sensitive work of an unattended task', async () => {
    engine.respond = (request) =>
      Promise.resolve(
        request.prompt.includes('TỪ CHỐI')
          ? report('done', 'Đã bỏ phần deploy')
          : report('needs_approval', 'Cần deploy', 'deploy lên server'),
      );
    const created = await createSchedule();
    const runNow = () => app.callApi('POST', `/api/schedules/${created.id}/runs`);
    await runNow();
    await waitForRun(created.id, 'succeeded');
    expect(engine.requests[0]?.prompt).toContain('KHÔNG có người duyệt');
    expect(await pendingApprovals()).toEqual([]);

    engine.respond = () =>
      Promise.resolve(report('needs_approval', 'Cần deploy', 'deploy lên server'));
    await runNow();
    const failed = await waitForRun(created.id, 'failed', 2);
    expect((await readTask(failed.runs[0]?.task?.id ?? '')).statusNote).toContain('deploy');
    expect(await pendingApprovals()).toEqual([]);
  });

  it('fails an unattended task instead of waiting when no superior can review', async () => {
    const workflow = (
      await app.callApi('POST', `/api/departments/${department.id}/workflows`, {
        name: 'Có duyệt',
        source: { kind: 'blank' },
      })
    ).body as { id: string };
    const saved = await app.callApi('PUT', `/api/workflows/${workflow.id}/steps`, {
      steps: [
        {
          name: 'Viết',
          ownerRole: 'dev',
          gate: 'lead_approval',
          onFail: 'stop',
          returnToStepIndex: null,
          maxRetries: 0,
          requiredOutput: '',
        },
      ],
    });
    expect(saved.statusCode, JSON.stringify(saved.body)).toBe(200);
    const created = await createSchedule({}, { workflowId: workflow.id });
    await app.callApi('POST', `/api/schedules/${created.id}/runs`);
    const failed = await waitForRun(created.id, 'failed');
    expect((await readTask(failed.runs[0]?.task?.id ?? '')).statusNote).toContain(
      'không có cấp trên đang bật',
    );
    expect(await pendingApprovals()).toEqual([]);
  });

  it('shows why a due run could not start and keeps it due', async () => {
    const workflow = (
      await app.callApi('POST', `/api/departments/${department.id}/workflows`, {
        name: 'Tạm',
        source: { kind: 'blank' },
      })
    ).body as { id: string };
    const created = await createSchedule({}, { workflowId: workflow.id });
    await app.callApi('POST', `/api/departments/${department.id}/workflows`, {
      name: 'Khác',
      source: { kind: 'blank' },
    });
    app.database.prepare('DELETE FROM workflows WHERE id = ?').run(workflow.id);
    makeDue(created.id, new Date(Date.now() - DAY_MS));

    const stuck = await waitFor(
      () => readSchedule(created.id),
      (schedule) => schedule.problem !== null,
      'the problem',
    );
    expect(stuck.problem).toContain('quy trình');
    expect(stuck.runs).toEqual([]);

    // Fixing the template clears the problem and the missed run is caught up right away.
    const fixed = await app.callApi(
      'PUT',
      `/api/schedules/${created.id}`,
      requestBody({ timing: created.timing }),
    );
    expect(fixed.statusCode, JSON.stringify(fixed.body)).toBe(200);
    expect((await waitForRun(created.id, 'succeeded')).problem).toBeNull();
  });

  it('refuses a wrong template and protects the department', async () => {
    const save = async (overrides: Record<string, unknown>, task = {}) =>
      (await app.callApi('POST', '/api/schedules', requestBody(overrides, task))).statusCode;
    expect(await save({ timing: { kind: 'daily', time: '25:00' } })).toBe(400);
    expect(await save({ timing: { kind: 'weekly', weekdays: [], time: '08:00' } })).toBe(400);
    expect(await save({ outputStepId: 'khong-co' })).toBe(400);
    expect(await save({}, { workingDirectory: tmpdir() })).toBe(403);

    const created = await createSchedule();
    app.database.prepare('DELETE FROM positions').run();
    const refused = await app.callApi('DELETE', `/api/departments/${department.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toMatchObject({ error: { code: 'DEPARTMENT_HAS_SCHEDULES' } });
    expect((await app.callApi('DELETE', `/api/schedules/${created.id}`)).statusCode).toBe(204);
    expect((await app.callApi('DELETE', `/api/departments/${department.id}`)).statusCode).toBe(204);
  });

  it('removes the worktree of old runs and keeps task and branch', async () => {
    const created = await createSchedule();
    await app.callApi('POST', `/api/schedules/${created.id}/runs`);
    const oldTaskId = (await waitForRun(created.id, 'succeeded')).runs[0]?.task?.id ?? '';
    const readWorktree = () =>
      (
        app.database.prepare('SELECT worktree_path FROM tasks WHERE id = ?').get(oldTaskId) as {
          worktree_path: string | null;
        }
      ).worktree_path;
    const worktree = readWorktree();
    if (worktree === null) throw new Error('the first run has no worktree');
    // The old run now has as many newer runs as are kept, minus the one created below.
    const insertRun = app.database.prepare(
      "INSERT INTO schedule_runs (id, schedule_id, run_trigger, due_at, created_at) VALUES (?, ?, 'manual', 'x', '2099-01-01')",
    );
    for (let index = 1; index < KEPT_TASK_WORKSPACES; index += 1) {
      insertRun.run(`filler-${index}`, created.id);
    }
    expect(existsSync(worktree)).toBe(true);
    // Also after "Chạy ngay": a schedule that is off is never due.
    await app.callApi('POST', `/api/schedules/${created.id}/runs`);

    await waitFor(readWorktree, (value) => value === null, 'the old worktree to be released');
    await waitFor(
      () => existsSync(worktree),
      (exists) => !exists,
      'the folder to be removed',
    );
    // The new run works in the same repository: let it end before the folder is deleted.
    await waitFor(
      () => app.database.prepare("SELECT id FROM tasks WHERE status <> 'succeeded'").all(),
      (unfinished) => unfinished.length === 0,
      'the new run to finish',
    );
    expect((await readTask(oldTaskId)).status).toBe('succeeded');
    const branches = execFileSync('git', ['branch', '--list', `agent/${oldTaskId}`], {
      cwd: project,
      encoding: 'utf8',
    });
    expect(branches).toContain(oldTaskId);
  });
});
