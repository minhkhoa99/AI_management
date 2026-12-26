import { expect, it } from 'vitest';
import { buildHandoverNodes, describeClipboard } from './handover-nodes';

it('hands one step over and waits for the answer', () => {
  const [give, wait] = buildHandoverNodes({ stepId: 's-1', stepName: 'Phân loại' });
  expect(give).toMatchObject({
    name: 'Giao: Phân loại',
    type: 'n8n-nodes-base.set',
    parameters: {
      assignments: {
        assignments: [
          { name: 'aiteam', type: 'object', value: '={{ { "version": 1, "stepId": "s-1" } }}' },
          { name: 'input', type: 'string', value: '={{ $json }}' },
          { name: 'resumeUrl', type: 'string', value: '={{ $execution.resumeUrl }}' },
        ],
      },
    },
  });
  expect(wait).toMatchObject({
    name: 'Chờ: Phân loại',
    type: 'n8n-nodes-base.wait',
    parameters: { resume: 'webhook', httpMethod: 'POST' },
  });
});

it('gives nodes the n8n editor can paste, already connected', () => {
  const pasted = JSON.parse(describeClipboard({ stepId: 's-1', stepName: 'Phân loại' })) as {
    nodes: Array<{ name: string; id: string; position: number[] }>;
    connections: unknown;
  };
  expect(pasted.nodes.map(({ name }) => name)).toEqual(['Giao: Phân loại', 'Chờ: Phân loại']);
  expect(pasted.connections).toEqual({
    'Giao: Phân loại': { main: [[{ node: 'Chờ: Phân loại', type: 'main', index: 0 }]] },
  });
});
