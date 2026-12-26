import { n8nFlowListSchema, n8nFlowPermissionSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { N8nHarness } from '../../test-support/n8n-harness';

describe('flows that may hand over work', { timeout: 60_000 }, () => {
  let harness: N8nHarness;
  const url = (suffix: string) => `/api/n8n/connections/${harness.connectionId}${suffix}`;
  const allow = (allowed: boolean) =>
    harness.app.callApi('PATCH', url('/flows/flow/handover'), { allowed });
  const countAllowed = () =>
    harness.app.database.prepare('SELECT flow_id FROM n8n_flow_permissions').all().length;

  beforeEach(async () => {
    harness = await N8nHarness.start();
    harness.n8n.flows = [{ id: 'flow', name: 'Email', active: true, nodes: [], connections: {} }];
    await allow(false);
  });

  afterEach(async () => {
    await harness.close();
  });

  it('says how many runs already wait, and shows the choice in the list', async () => {
    const step = await harness.createStep();
    harness.handOver(step.id);
    harness.handOver(step.id);
    harness.workOnce();
    expect(await harness.listRequests()).toEqual([]);
    const allowed = await allow(true);
    expect(n8nFlowPermissionSchema.parse(allowed.body)).toEqual({ waitingRunCount: 2 });
    const listed = await harness.app.callApi('GET', url('/flows'));
    expect(n8nFlowListSchema.parse(listed.body).flows[0]?.handover).toBe(true);
    // Twice is the same as once.
    expect((await allow(true)).statusCode).toBe(200);
    expect(countAllowed()).toBe(1);
  });

  it('allows nothing when the runs of n8n cannot be read', async () => {
    harness.n8n.respondWith('GET', '/api/v1/executions', () => ({ status: 403 }));
    expect((await allow(true)).statusCode).toBeGreaterThanOrEqual(400);
    expect(countAllowed()).toBe(0);
  });

  it('still returns the result of work taken before it was forbidden', async () => {
    await allow(true);
    const step = await harness.createStep();
    const runId = harness.handOver(step.id);
    const { id } = await harness.waitForStatus(runId, 'waiting_approval');
    await allow(false);
    harness.handOver(step.id);
    await harness.decide(id, 'approve');
    await harness.waitForStatus(runId, 'returned');
    expect(await harness.listRequests()).toHaveLength(1);
  });

  it('keeps a server that still waits for results', async () => {
    await allow(true);
    const step = await harness.createStep();
    const runId = harness.handOver(step.id);
    const { id } = await harness.waitForStatus(runId, 'waiting_approval');
    const move = () =>
      harness.app.callApi('PUT', url(''), {
        name: 'n8n',
        baseUrl: 'http://localhost:1',
        apiKey: 'khac',
      });
    const busy = { statusCode: 409, body: { error: { code: 'N8N_CONNECTION_BUSY' } } };
    expect(await move()).toMatchObject(busy);
    expect(await harness.app.callApi('DELETE', url(''))).toMatchObject(busy);
    await harness.decide(id, 'skip');
    await harness.waitForStatus(runId, 'returned');
    // Another server may use the same flow ids.
    expect((await move()).statusCode).toBeLessThan(300);
    expect(countAllowed()).toBe(0);
    expect((await harness.app.callApi('DELETE', url(''))).statusCode).toBeLessThan(300);
  });

  it('creates a flow with a saved step, and no other', async () => {
    const step = await harness.createStep();
    const create = (stepId: string) =>
      harness.app.callApi('POST', url('/flows'), {
        draft: {
          name: 'Luồng',
          nodes: [
            {
              name: 'Giờ',
              type: 'n8n-nodes-base.scheduleTrigger',
              typeVersion: 1.2,
              parameters: {},
            },
            {
              name: 'Phân loại',
              type: 'aiteam.step',
              typeVersion: 1,
              parameters: { step: stepId },
            },
          ],
          links: [{ from: 'Giờ', to: 'Phân loại' }],
        },
      });
    expect(await create('mat')).toMatchObject({
      statusCode: 400,
      body: { error: { code: 'N8N_DRAFT_INVALID' } },
    });
    expect((await create(step.id)).statusCode).toBe(201);
  });
});
