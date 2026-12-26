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

describe('describeDraft', () => {
  it('names what to check and which accounts are missing', () => {
    expect(describeDraft(branching)).toEqual({
      draft: branching,
      nodesToReview: ['Sai'],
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
