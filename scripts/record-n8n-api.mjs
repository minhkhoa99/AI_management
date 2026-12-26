/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
// Records real answers of the n8n public API for the contract test of HttpN8nGateway.
//
//   N8N_URL=http://localhost:5679 N8N_API_KEY=... node scripts/record-n8n-api.mjs
//
// With --check-catalog it records nothing: it turns on one flow per step of the AI's node catalog, to
// make sure n8n accepts every example (accounts and lists left to the user are fine).
//
// Use a throw-away n8n. The script creates one flow, turns it on and off, and deletes it. The key
// needs workflow:create/read/list/activate/deactivate/delete and execution:list. Only fields the
// gateway reads are written, so no account of the server ends up in the fixture.
import { readFileSync, writeFileSync } from 'node:fs';
import { transform } from 'esbuild';

const FIXTURE_URL = new URL(
  '../apps/server/src/modules/n8n/infrastructure/adapters/__fixtures__/n8n-api.json',
  import.meta.url,
);
const CATALOG_URL = new URL(
  '../apps/server/src/modules/n8n/domain/n8n-node-catalog.ts',
  import.meta.url,
);
const { N8N_URL, N8N_API_KEY } = process.env;
if (!N8N_URL || !N8N_API_KEY) {
  console.error('Set N8N_URL and N8N_API_KEY.');
  process.exit(1);
}

async function callN8n(method, path, body) {
  const response = await fetch(`${N8N_URL}/api/v1${path}`, {
    method,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
    headers: { 'x-n8n-api-key': N8N_API_KEY, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : JSON.parse(text) };
}

const pick = (source, keys) =>
  Object.fromEntries(keys.filter((key) => key in source).map((key) => [key, source[key]]));
const FLOW_KEYS = ['id', 'name', 'active', 'isArchived', 'nodes', 'connections', 'settings'];

const schedule = {
  id: 'n1',
  name: 'Mỗi phút',
  type: 'n8n-nodes-base.scheduleTrigger',
  typeVersion: 1.2,
  position: [0, 0],
  parameters: { rule: { interval: [{ field: 'seconds', secondsInterval: 2 }] } },
};
const step = (id, name, type, typeVersion, parameters) => ({
  id,
  name,
  type: `n8n-nodes-base.${type}`,
  typeVersion,
  position: [240, 0],
  parameters,
});
const link = (to) => ({ main: [[{ node: to, type: 'main', index: 0 }]] });
const flow = {
  name: 'Mẫu ghi API',
  nodes: [
    schedule,
    step('n2', 'Ghi ngày', 'set', 3.4, { options: {} }),
    step('n3', 'Kết thúc', 'noOp', 1, {}),
  ],
  connections: { 'Mỗi phút': link('Ghi ngày'), 'Ghi ngày': link('Kết thúc') },
  settings: { executionOrder: 'v1' },
};
const flowMissingCredential = {
  ...flow,
  name: 'Mẫu thiếu tài khoản',
  nodes: [schedule, step('n2', 'Gửi', 'telegram', 1.2, { chatId: '1', text: 'x' })],
  connections: { 'Mỗi phút': link('Gửi') },
};

const createdIds = [];

/** Turns on "schedule → step" for every catalog entry; returns how many n8n refused. */
async function checkCatalog() {
  const catalogSource = readFileSync(CATALOG_URL, 'utf8');
  const { code } = await transform(catalogSource, { loader: 'ts', format: 'esm' });
  const { N8N_NODE_CATALOG } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  );
  const start = {
    ...schedule,
    name: 'Bắt đầu',
    parameters: { rule: { interval: [{ field: 'days' }] } },
  };
  let refusedCount = 0;
  for (const { type, typeVersion, isTrigger, exampleParameters } of N8N_NODE_CATALOG) {
    const tried = {
      id: 'n2',
      name: 'Thử',
      type,
      typeVersion,
      position: [240, 0],
      parameters: exampleParameters,
    };
    const created = await callN8n('POST', '/workflows', {
      name: `Thử ${type}`,
      nodes: isTrigger ? [tried] : [start, tried],
      connections: isTrigger ? {} : { 'Bắt đầu': link('Thử') },
      settings: { executionOrder: 'v1' },
    });
    createdIds.push(created.body.id);
    const activated = await callN8n('POST', `/workflows/${created.body.id}/activate`, {});
    const reasons = (activated.body.message ?? '').match(/^ {2}- .*$/gm) ?? [];
    // Accounts, and lists the user picks from, are filled in on n8n.
    const pickedParameters = Object.keys(exampleParameters).filter(
      (key) => exampleParameters[key]?.mode === 'list' && exampleParameters[key].value === '',
    );
    const isLeftToUser = (reason) =>
      reason.includes('Missing required credential') ||
      pickedParameters.some((key) => reason.endsWith(`required parameters: ${key}`));
    const accepted =
      activated.status === 200 || (reasons.length > 0 && reasons.every(isLeftToUser));
    if (!accepted) refusedCount += 1;
    console.log(
      `${accepted ? 'ok  ' : 'FAIL'} ${type} ${typeVersion} ${activated.status === 200 ? '' : activated.body.message}`,
    );
  }
  return refusedCount;
}

async function recordAnswers() {
  const created = await callN8n('POST', '/workflows', flow);
  createdIds.push(created.body.id);
  const incomplete = await callN8n('POST', '/workflows', flowMissingCredential);
  createdIds.push(incomplete.body.id);
  const activated = await callN8n('POST', `/workflows/${created.body.id}/activate`, {});
  const refused = await callN8n('POST', `/workflows/${incomplete.body.id}/activate`, {});
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const deactivated = await callN8n('POST', `/workflows/${created.body.id}/deactivate`, {});
  const listed = await callN8n('GET', '/workflows?limit=100&excludePinnedData=true');
  const executions = await callN8n('GET', '/executions?limit=2');
  const fixture = {
    createFlow: { status: created.status, body: pick(created.body, FLOW_KEYS) },
    activateFlow: { status: activated.status, body: pick(activated.body, FLOW_KEYS) },
    activateRefused: refused,
    deactivateFlow: { status: deactivated.status, body: pick(deactivated.body, FLOW_KEYS) },
    listFlows: {
      status: listed.status,
      body: {
        data: listed.body.data
          .filter(({ id }) => createdIds.includes(id))
          .map((item) => pick(item, FLOW_KEYS)),
        nextCursor: listed.body.nextCursor,
      },
    },
    listExecutions: {
      status: executions.status,
      body: {
        data: executions.body.data.map((item) =>
          pick(item, ['id', 'workflowId', 'status', 'startedAt', 'stoppedAt', 'mode', 'finished']),
        ),
        nextCursor: null,
      },
    },
  };
  writeFileSync(FIXTURE_URL, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`Wrote ${FIXTURE_URL.pathname}`);
}

try {
  if (process.argv.includes('--check-catalog')) {
    if ((await checkCatalog()) > 0) process.exitCode = 1;
  } else {
    await recordAnswers();
  }
} finally {
  for (const id of createdIds) await callN8n('POST', `/workflows/${id}/deactivate`, {});
  for (const id of createdIds) {
    // n8n answers 409 while it is still turning the flow off.
    let removed = await callN8n('DELETE', `/workflows/${id}`);
    for (let attempt = 0; removed.status === 409 && attempt < 10; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      removed = await callN8n('DELETE', `/workflows/${id}`);
    }
    if (removed.status !== 200) console.error(`Flow ${id} was not deleted: ${removed.status}`);
  }
}
