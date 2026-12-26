import type { N8nDraftNode } from '@aiteam/contracts';

export interface HandoverStep {
  stepId: string;
  stepName: string;
  /** Expression of n8n for what is handed over; default: everything the node before gave. */
  inputExpression?: string;
}

/**
 * The two nodes that hand a step over: one says what, one waits for the answer. Checked against
 * n8n 2.50.20; readHandover reads what the first one makes.
 */
export function buildHandoverNodes({
  stepId,
  stepName,
  inputExpression = '={{ $json }}',
}: HandoverStep): [N8nDraftNode, N8nDraftNode] {
  const assign = (name: string, type: string, value: string) => ({ id: name, name, type, value });
  return [
    {
      name: `Giao: ${stepName}`,
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      parameters: {
        assignments: {
          assignments: [
            assign(
              'aiteam',
              'object',
              `={{ { "version": 1, "stepId": ${JSON.stringify(stepId)} } }}`,
            ),
            assign('input', 'string', inputExpression),
            assign('resumeUrl', 'string', '={{ $execution.resumeUrl }}'),
          ],
        },
        options: {},
      },
    },
    {
      name: `Chờ: ${stepName}`,
      type: 'n8n-nodes-base.wait',
      typeVersion: 1.1,
      parameters: { resume: 'webhook', httpMethod: 'POST', options: {} },
    },
  ];
}

/** Text to paste into the n8n editor. */
export function describeClipboard(step: HandoverStep): string {
  const [give, wait] = buildHandoverNodes(step);
  return JSON.stringify({
    nodes: [
      { ...give, id: 'aiteam-giao', position: [0, 0] },
      { ...wait, id: 'aiteam-cho', position: [220, 0] },
    ],
    connections: { [give.name]: { main: [[{ node: wait.name, type: 'main', index: 0 }]] } },
  });
}
