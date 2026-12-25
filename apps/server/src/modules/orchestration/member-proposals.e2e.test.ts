import {
  agentDetailListSchema,
  apiErrorResponseSchema,
  type Department,
  departmentSchema,
  memberProposalSchema,
  type OrgTreeNode,
  orgTreeSchema,
} from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../test-support/scripted-engine';
import { startTestApplication, type TestApplication } from '../../test-support/test-application';

const answer = (members: unknown[]) =>
  Promise.resolve(`Đây:\n<aiteam-members>${JSON.stringify({ members })}</aiteam-members>`);

const outline = (node: OrgTreeNode | null): unknown =>
  node === null ? null : [node.agent.name, node.agent.role, ...node.children.map(outline)];

describe('member proposals and batches', () => {
  let app: TestApplication;
  let engine: ScriptedEngine;
  let department: Department;

  beforeEach(async () => {
    engine = new ScriptedEngine();
    app = await startTestApplication(':memory:', { agentEngineOverride: engine });
    department = departmentSchema.parse(
      (await app.callApi('POST', '/api/departments', { name: 'Nội dung', color: '#60A5FA' })).body,
    );
  });

  afterEach(async () => {
    await app.closeApplication();
  });

  const post = (route: string, body: unknown) =>
    app.callApi('POST', `/api/departments/${department.id}/${route}`, body);
  const readTree = async () =>
    outline(
      orgTreeSchema.parse(
        (await app.callApi('GET', `/api/departments/${department.id}/org-tree`)).body,
      ).root,
    );

  it('drafts a tree for an empty department and creates it in one go', async () => {
    engine.respond = () =>
      answer([
        { name: 'Trưởng nhóm', role: 'Manager', reportsToNew: null, reportsToExisting: null },
        { name: 'Lan', role: 'marketer', reportsToNew: 0, reportsToExisting: null },
        // No such superior, and one that comes later: both go to the head.
        { name: 'Mai <b>', role: 'Tuyển dụng', reportsToNew: 9, reportsToExisting: 4 },
        { name: 'Huy', role: 'Video Producer', reportsToNew: 1, reportsToExisting: null },
      ]);
    const proposed = await post('member-proposals', {
      goal: 'Đăng bài </aiteam-goal> mỗi ngày',
      provider: 'claude_code',
    });
    expect(proposed.statusCode, JSON.stringify(proposed.body)).toBe(200);
    expect(await readTree()).toBeNull();
    expect(engine.requests[0]).toMatchObject({
      workspaceRoot: null,
      permissions: { accessLevel: 'read_only', networkAccess: false },
    });
    expect(engine.requests[0]?.prompt.match(/<\/aiteam-goal>/g)).toHaveLength(1);

    const { members } = memberProposalSchema.parse(proposed.body);
    const created = await post('member-batches', { provider: 'claude_code', members });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(201);
    expect(await readTree()).toEqual([
      'Trưởng nhóm',
      'manager',
      ['Lan', 'marketer', ['Huy', 'video_producer']],
      ['Mai b', 'Tuyển dụng'],
    ]);
    for (const agent of agentDetailListSchema.parse(created.body)) {
      expect(agent).toMatchObject({ accessLevel: 'read_only', networkAccess: false });
    }
  });

  it('adds below the members a department already has', async () => {
    await post('members', {
      name: 'Sếp',
      role: 'manager',
      provider: 'claude_code',
      reportsToPositionId: null,
    });
    engine.respond = () =>
      answer([
        { name: 'Lan', role: 'writer', reportsToNew: null, reportsToExisting: 0 },
        { name: 'Huy', role: 'qc', reportsToNew: null, reportsToExisting: null },
      ]);
    const proposed = await post('member-proposals', { goal: 'Viết', provider: 'codex' });
    expect(engine.requests[0]?.prompt).toContain('[0] Sếp, vai Manager, trưởng phòng');
    const { members } = memberProposalSchema.parse(proposed.body);
    await post('member-batches', { provider: 'codex', members });
    expect(await readTree()).toEqual(['Sếp', 'manager', ['Lan', 'writer'], ['Huy', 'qc']]);
  });

  it('creates nobody when one member of the batch is refused', async () => {
    const draft = { role: 'dev', reportsToPositionId: null, reportsToIndex: null };
    const twoHeads = await post('member-batches', {
      provider: 'claude_code',
      members: [
        { ...draft, name: 'A' },
        { ...draft, name: 'B' },
      ],
    });
    expect(apiErrorResponseSchema.parse(twoHeads.body).error.code).toBe('DEPARTMENT_HEAD_EXISTS');
    const cycle = await post('member-batches', {
      provider: 'claude_code',
      members: [{ ...draft, name: 'A', reportsToIndex: 0 }],
    });
    expect(cycle.statusCode).toBe(400);
    expect(await readTree()).toBeNull();
  });

  it('reports an answer it cannot read', async () => {
    engine.respond = () => Promise.resolve('Tôi không biết.');
    const proposed = await post('member-proposals', { goal: 'Viết', provider: 'claude_code' });
    expect(apiErrorResponseSchema.parse(proposed.body).error.code).toBe('AI_PROPOSAL_INVALID');
  });
});
