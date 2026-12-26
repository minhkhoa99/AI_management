/* eslint-disable id-denylist -- `data` is a field name of the n8n API */
// Records real answers of the n8n public API for the contract test of HttpN8nGateway.
//
//   N8N_URL=http://localhost:5679 N8N_API_KEY=... node scripts/record-n8n-api.mjs
//
// With --check-catalog it records nothing: it turns on one flow per step of the AI's node catalog, to
// make sure n8n accepts every example (accounts and lists left to the user are fine).
//
// Use a throw-away n8n. The script creates a few flows, turns them on and off, and deletes them. The key
// needs workflow:create/read/list/activate/deactivate/delete and execution:list/read. Only fields the
// gateway reads are written, so no account of the server ends up in the fixture.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { transform } from 'esbuild';

const FIXTURE_URL = new URL(
  '../apps/server/src/modules/n8n/infrastructure/adapters/__fixtures__/n8n-api.json',
  import.meta.url,
);
const WAITS_FIXTURE_URL = new URL('./n8n-waiting-runs.json', FIXTURE_URL);
const CATALOG_URL = new URL(
  '../apps/server/src/modules/n8n/domain/n8n-node-catalog.ts',
  import.meta.url,
);
const HANDOVER_NODES_URL = new URL('./handover-nodes.ts', CATALOG_URL);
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

async function importTypeScript(url) {
  const { code } = await transform(readFileSync(url, 'utf8'), { loader: 'ts', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** Turns on "schedule → step" for every catalog entry; returns how many n8n refused. */
async function checkCatalog() {
  const { N8N_NODE_CATALOG } = await importTypeScript(CATALOG_URL);
  const { buildHandoverNodes } = await importTypeScript(HANDOVER_NODES_URL);
  const handover = buildHandoverNodes({ stepId: 'mau', stepName: 'Thử' }).map((node) => ({
    type: node.type,
    typeVersion: node.typeVersion,
    isTrigger: false,
    exampleParameters: node.parameters,
  }));
  const start = {
    ...schedule,
    name: 'Bắt đầu',
    parameters: { rule: { interval: [{ field: 'days' }] } },
  };
  let refusedCount = 0;
  for (const { type, typeVersion, isTrigger, exampleParameters } of [
    ...N8N_NODE_CATALOG,
    ...handover,
  ]) {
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

const handOver = (name) =>
  step(name, name, 'set', 3.4, {
    mode: 'raw',
    jsonOutput:
      "={{ JSON.stringify({ aiteam: { version: 1, stepId: 'buoc' }, input: $json.v ?? null, resumeUrl: $execution.resumeUrl }) }}",
    options: {},
  });
const waitForAnswer = (name) => ({
  ...step(name, name, 'wait', 1.1, {
    resume: 'webhook',
    httpMethod: 'POST',
    responseMode: 'onReceived',
    options: {},
  }),
  webhookId: randomUUID(),
});
const twoItems = step('items', 'Hai mục', 'code', 2, {
  jsCode: 'return [{ json: { v: 1 } }, { json: { v: 2 } }]',
});
const outputs = (...targets) => ({
  main: targets.map((nodes) => nodes.map((node) => ({ node, type: 'main', index: 0 }))),
});
/** Flows that stop at a Wait node; `resumes`: waits to answer before the run is recorded. */
const WAITING_FLOWS = {
  oneItem: {
    nodes: [handOver('Giao'), waitForAnswer('Chờ')],
    connections: { Gọi: outputs(['Giao']), Giao: outputs(['Chờ']) },
  },
  secondRound: {
    resumes: 1,
    nodes: [
      twoItems,
      step('loop', 'Lặp', 'splitInBatches', 3, { batchSize: 1, options: {} }),
      handOver('Giao'),
      waitForAnswer('Chờ'),
    ],
    connections: {
      Gọi: outputs(['Hai mục']),
      'Hai mục': outputs(['Lặp']),
      Lặp: outputs([], ['Giao']),
      Giao: outputs(['Chờ']),
      Chờ: outputs(['Lặp']),
    },
  },
  twoBranches: {
    nodes: [handOver('Giao A'), waitForAnswer('Chờ A'), handOver('Giao B'), waitForAnswer('Chờ B')],
    connections: {
      Gọi: outputs(['Giao A', 'Giao B']),
      'Giao A': outputs(['Chờ A']),
      'Giao B': outputs(['Chờ B']),
    },
  },
  twoItems: {
    nodes: [twoItems, handOver('Giao'), waitForAnswer('Chờ')],
    connections: {
      Gọi: outputs(['Hai mục']),
      'Hai mục': outputs(['Giao']),
      Giao: outputs(['Chờ']),
    },
  },
  ownWait: { nodes: [waitForAnswer('Chờ')], connections: { Gọi: outputs(['Chờ']) } },
  finished: { nodes: [], connections: {}, status: 'success' },
};

async function repeatUntil(attempt) {
  for (let count = 0; count < 40; count += 1) {
    const answer = await attempt();
    if (answer) return answer;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('n8n took too long');
}

/** Starts one flow and returns its run once it stopped. */
async function recordRun(name, { nodes, connections, resumes = 0, status = 'waiting' }) {
  const path = `ghi-${name}-${Date.now()}`;
  const trigger = {
    ...step('hook', 'Gọi', 'webhook', 2, {
      path,
      httpMethod: 'GET',
      responseMode: 'onReceived',
      options: {},
    }),
    webhookId: randomUUID(),
  };
  const created = await callN8n('POST', '/workflows', {
    name: `Ghi ${name}`,
    nodes: [trigger, ...nodes],
    connections,
    settings: { executionOrder: 'v1' },
  });
  createdIds.push(created.body.id);
  await callN8n('POST', `/workflows/${created.body.id}/activate`, {});
  // The webhook answers a moment after the flow is on.
  await repeatUntil(async () => (await fetch(`${N8N_URL}/webhook/${path}`)).ok);
  const waitsAt = (round) => async () => {
    const query = `workflowId=${created.body.id}&includeData=true&limit=1`;
    const { body } = await callN8n('GET', `/executions?${query}`);
    const [latest] = body.data;
    const { lastNodeExecuted, runData } = latest?.data?.resultData ?? {};
    return latest?.status === status && runData[lastNodeExecuted].length > round ? latest : null;
  };
  let latest = await repeatUntil(waitsAt(0));
  for (let round = 1; round <= resumes; round += 1) {
    const url = JSON.stringify(latest).match(/http[^"]*webhook-waiting[^"]*/)[0];
    await fetch(url, { method: 'POST' });
    latest = await repeatUntil(waitsAt(round));
  }
  const { body, status: httpStatus } = await callN8n(
    'GET',
    `/executions/${latest.id}?includeData=true`,
  );
  const { lastNodeExecuted, runData } = body.data.resultData;
  return {
    status: httpStatus,
    body: {
      ...pick(body, ['id', 'workflowId', 'status', 'stoppedAt']),
      data: {
        resultData: {
          lastNodeExecuted,
          runData: Object.fromEntries(
            Object.entries(runData).map(([node, rounds]) => [
              node,
              rounds.map((round) => pick(round, ['source', 'executionStatus', 'data'])),
            ]),
          ),
        },
      },
    },
  };
}

async function recordWaitingRuns() {
  const fixture = {};
  for (const [name, waitingFlow] of Object.entries(WAITING_FLOWS)) {
    fixture[name] = await recordRun(name, waitingFlow);
  }
  const listed = await callN8n(
    'GET',
    `/executions?status=waiting&workflowId=${fixture.oneItem.body.workflowId}&limit=100`,
  );
  fixture.listWaiting = {
    status: listed.status,
    body: {
      data: listed.body.data.map((item) =>
        pick(item, ['id', 'workflowId', 'status', 'startedAt', 'stoppedAt']),
      ),
      nextCursor: null,
    },
  };
  fixture.missing = await callN8n('GET', '/executions/999999?includeData=true');
  // The address to resume a run carries n8n's signature.
  const text = JSON.stringify(fixture, null, 2).replace(/signature=[0-9a-f]+/g, 'signature=mau');
  writeFileSync(WAITS_FIXTURE_URL, `${text}\n`);
  console.log(`Wrote ${WAITS_FIXTURE_URL.pathname}`);
}

try {
  if (process.argv.includes('--check-catalog')) {
    if ((await checkCatalog()) > 0) process.exitCode = 1;
  } else {
    await recordAnswers();
    await recordWaitingRuns();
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
