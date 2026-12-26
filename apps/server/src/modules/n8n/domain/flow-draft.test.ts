import type { N8nFlowDraft } from '@aiteam/contracts';
import { describe, expect, it } from 'vitest';
import { describeDraft, findDraftProblems, toN8nFlow } from './flow-draft';
import { N8N_NODE_CATALOG } from './n8n-node-catalog';

const node = (name: string, type: string, parameters: Record<string, unknown> = {}) => ({
  name,
  type: `n8n-nodes-base.${type}`,
  typeVersion:
    N8N_NODE_CATALOG.find((known) => known.type === `n8n-nodes-base.${type}`)?.typeVersion ?? 1,
  parameters,
});
const link = (from: string, to: string, output = 0) => ({ from, output, to, input: 0 });
const draft = (nodes: N8nFlowDraft['nodes'], links: N8nFlowDraft['links'] = []): N8nFlowDraft => ({
  name: 'Luồng',
  nodes,
  links,
});

const start = node('Giờ', 'scheduleTrigger');
const branching = draft(
  [start, node('Nếu', 'if'), node('Đúng', 'telegram'), node('Sai', 'httpRequest')],
  [link('Giờ', 'Nếu'), link('Nếu', 'Đúng'), link('Nếu', 'Sai', 1)],
);

describe('findDraftProblems', () => {
  it('accepts branches and loops', () => {
    expect(findDraftProblems(branching)).toEqual([]);
    expect(
      findDraftProblems(
        draft(
          [start, node('Lặp', 'splitInBatches'), node('Gửi', 'telegram')],
          [link('Giờ', 'Lặp'), link('Lặp', 'Gửi', 1), link('Gửi', 'Lặp')],
        ),
      ),
    ).toEqual([]);
  });

  it('accepts every input a merge has', () => {
    const merging = (parameters: Record<string, unknown>, input: number) =>
      findDraftProblems(
        draft([start, node('Gộp', 'merge', parameters)], [{ ...link('Giờ', 'Gộp'), input }]),
      );
    expect(merging({}, 1)).toEqual([]);
    expect(merging({ numberInputs: 3 }, 2)).toEqual([]);
  });

  it.each([
    [
      'a step outside the catalog',
      draft([start, node('Lệnh', 'executeCommand')], [link('Giờ', 'Lệnh')]),
      'Lệnh',
    ],
    ['ssh', draft([start, node('Máy chủ', 'ssh')], [link('Giờ', 'Máy chủ')]), 'Máy chủ'],
    ['another version', draft([{ ...start, typeVersion: 99 }]), '99'],
    [
      'the same name twice',
      draft([start, node('A', 'set'), node('A', 'set')], [link('Giờ', 'A')]),
      'trùng',
    ],
    ['no start', draft([node('A', 'set')]), 'bắt đầu'],
    ['two starts', draft([start, node('Web', 'webhook')]), 'bắt đầu'],
    ['a link to nowhere', draft([start], [link('Giờ', 'Mất')]), 'Mất'],
    ['a link from nowhere', draft([start], [link('Mất', 'Giờ')]), 'Mất'],
    [
      'a link into the start',
      draft([start, node('A', 'set')], [link('Giờ', 'A'), link('A', 'Giờ')]),
      'Giờ',
    ],
    [
      'an output that is not there',
      draft([start, node('A', 'set')], [link('Giờ', 'A', 1)]),
      'đầu ra',
    ],
    [
      'an input that is not there',
      draft([start, node('A', 'set')], [{ ...link('Giờ', 'A'), input: 1 }]),
      'đầu vào',
    ],
    [
      'a third input of a plain merge',
      draft([start, node('Gộp', 'merge')], [{ ...link('Giờ', 'Gộp'), input: 2 }]),
      'đầu vào',
    ],
    ['a step nothing leads to', draft([start, node('Rời', 'set')]), 'Rời'],
    [
      'a name that is special in JavaScript',
      draft([start, node('__proto__', 'set')], [link('Giờ', '__proto__')]),
      '__proto__',
    ],
  ])('refuses %s', (_label, refused, mention) => {
    const problems = findDraftProblems(refused);
    expect(problems.join('\n')).toContain(mention);
  });
});

describe('steps of aiteam', () => {
  const aiteamStep = (name: string, step: unknown) => ({
    name,
    type: 'aiteam.step',
    typeVersion: 1,
    parameters: { step, input: '={{ $json.text }}' },
  });
  const newStep = { name: 'Phân loại', instructions: 'Chọn nhóm.', result: { kind: 'text' } };
  const withStep = (step: unknown) =>
    draft(
      [start, aiteamStep('Phân loại', step), node('Gửi', 'telegram')],
      [link('Giờ', 'Phân loại'), link('Phân loại', 'Gửi')],
    );
  const savedStepIds = new Set(['s-1']);

  it('must be saved before the flow is created', () => {
    const rules = { savedStepIds, allowsNewSteps: false };
    expect(findDraftProblems(withStep('s-1'), rules)).toEqual([]);
    expect(findDraftProblems(withStep('s-2'), rules).join()).toContain('không có trong aiteam');
    expect(findDraftProblems(withStep(newStep), rules).join()).toContain('lưu nó');
    expect(findDraftProblems(withStep({ name: 'x' }), rules).join()).toContain('parameters');
  });

  it('may be new while drafting, and are listed for the user to save', () => {
    const drafted = withStep(newStep);
    expect(findDraftProblems(drafted, { savedStepIds, allowsNewSteps: true })).toEqual([]);
    expect(describeDraft(drafted).newSteps).toEqual([{ nodeName: 'Phân loại', step: newStep }]);
    expect(describeDraft(withStep('s-1')).newSteps).toEqual([]);
  });

  it('refuses a name one of its two nodes needs', () => {
    const clash = draft(
      [start, aiteamStep('A', 's-1'), node('Giao: A', 'set')],
      [link('Giờ', 'A'), link('A', 'Giao: A')],
    );
    expect(findDraftProblems(clash, { savedStepIds, allowsNewSteps: false }).join()).toContain(
      'trùng',
    );
  });

  it('become two connected nodes; the one with the result keeps the name', () => {
    const { nodes, connections } = toN8nFlow(withStep('s-1'), 'UTC');
    expect(nodes).toMatchObject([
      { name: 'Giờ', position: [0, 0] },
      { name: 'Giao: Phân loại', type: 'n8n-nodes-base.set', position: [240, 0] },
      { name: 'Phân loại', type: 'n8n-nodes-base.wait', position: [480, 0] },
      { name: 'Gửi', position: [720, 0] },
    ]);
    expect(JSON.stringify(nodes)).toContain('={{ $json.text }}');
    const to = (name: string) => ({ main: [[{ node: name, type: 'main', index: 0 }]] });
    expect(connections).toEqual({
      Giờ: to('Giao: Phân loại'),
      'Giao: Phân loại': to('Phân loại'),
      'Phân loại': to('Gửi'),
    });
  });
});

describe('describeDraft', () => {
  it('names what to check and which accounts are missing', () => {
    expect(describeDraft(branching)).toEqual({
      draft: branching,
      nodesToReview: ['Sai'],
      newSteps: [],
      credentialsNeeded: [{ nodeName: 'Đúng', label: 'Telegram' }],
    });
  });
});

describe('toN8nFlow', () => {
  it('writes the links of each output', () => {
    const flow = toN8nFlow(branching, 'Asia/Ho_Chi_Minh');
    expect(flow.connections['Nếu']).toEqual({
      main: [[{ node: 'Đúng', type: 'main', index: 0 }], [{ node: 'Sai', type: 'main', index: 0 }]],
    });
    expect(flow.settings).toEqual({ executionOrder: 'v1', timezone: 'Asia/Ho_Chi_Minh' });
    expect(flow.nodes).toMatchObject([
      { name: 'Giờ', position: [0, 0] },
      { name: 'Nếu', position: [240, 0] },
      { name: 'Đúng', position: [480, 0] },
      { name: 'Sai', position: [480, 160] },
    ]);
    expect(new Set((flow.nodes as Array<{ id: string }>).map(({ id }) => id)).size).toBe(4);
  });

  it('keeps outputs before the used one empty', () => {
    const flow = toN8nFlow(
      draft(
        [start, node('Nếu', 'if'), node('Sai', 'set')],
        [link('Giờ', 'Nếu'), link('Nếu', 'Sai', 1)],
      ),
      'UTC',
    );
    expect(flow.connections['Nếu']).toMatchObject({ main: [[], [{ node: 'Sai' }]] });
  });

  it('never carries credentials, and gives a webhook its id', () => {
    const smuggled = { ...node('Web', 'webhook', { path: 'x' }), credentials: { a: 1 } };
    const [written] = toN8nFlow(draft([smuggled]), 'UTC').nodes as Array<Record<string, unknown>>;
    expect(written).not.toHaveProperty('credentials');
    expect(written?.['webhookId']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
