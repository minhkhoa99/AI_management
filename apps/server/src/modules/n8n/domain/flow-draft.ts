import { randomUUID } from 'node:crypto';
import type { N8nFlowDraft, N8nFlowProposal } from '@aiteam/contracts';
import type { N8nFlowDefinition } from './n8n-flow';
import { type CatalogNode, N8N_NODE_CATALOG } from './n8n-node-catalog';

const catalogByType = new Map(N8N_NODE_CATALOG.map((known) => [known.type, known]));
const COLUMN_WIDTH = 240;
const ROW_HEIGHT = 160;

/**
 * Why a draft cannot be created; empty when it can. Written for both the user and the AI that is
 * asked to correct it. n8n itself accepts nearly anything until a flow is turned on.
 */
export function findDraftProblems(draft: N8nFlowDraft): string[] {
  const problems: string[] = [];
  const knownByName = new Map<string, CatalogNode>();
  for (const { name, type, typeVersion } of draft.nodes) {
    if (knownByName.has(name)) problems.push(`Tên bước bị trùng: "${name}".`);
    // n8n keys its links by name.
    if (name in {}) problems.push(`Tên bước không dùng được: "${name}".`);
    const known = catalogByType.get(type);
    if (known === undefined) {
      problems.push(`Bước "${name}" dùng loại không được phép: ${type}.`);
      continue;
    }
    if (known.typeVersion !== typeVersion) {
      problems.push(
        `Bước "${name}" phải dùng typeVersion ${known.typeVersion}, không phải ${typeVersion}.`,
      );
    }
    knownByName.set(name, known);
  }
  // The checks below would only repeat what an unknown step already causes.
  if (problems.length > 0) return problems;

  const starts = draft.nodes.filter(({ name }) => knownByName.get(name)?.isTrigger === true);
  if (starts.length !== 1) {
    problems.push(`Luồng phải có đúng một bước bắt đầu, hiện có ${starts.length}.`);
  }
  for (const { from, output, to } of draft.links) {
    const source = knownByName.get(from);
    const target = knownByName.get(to);
    if (source === undefined) problems.push(`Dây nối từ bước không có: "${from}".`);
    if (target === undefined) problems.push(`Dây nối tới bước không có: "${to}".`);
    if (target?.isTrigger === true) {
      problems.push(`Không nối dây vào bước bắt đầu "${to}".`);
    }
    if (source !== undefined && output >= source.outputs) {
      problems.push(`Bước "${from}" chỉ có ${source.outputs} đầu ra, không có output ${output}.`);
    }
  }
  if (problems.length > 0) return problems;

  const depths = measureDepths(draft);
  for (const { name } of draft.nodes) {
    if (!depths.has(name)) problems.push(`Không có dây nào dẫn tới bước "${name}".`);
  }
  return problems;
}

/** What the user has to look at before creating the flow. */
export function describeDraft(draft: N8nFlowDraft): N8nFlowProposal {
  return {
    draft,
    nodesToReview: draft.nodes
      .filter(({ type }) => catalogByType.get(type)?.needsReview === true)
      .map(({ name }) => name),
    credentialsNeeded: draft.nodes.flatMap(({ name, type }) => {
      const label = catalogByType.get(type)?.credentialLabel ?? null;
      return label === null ? [] : [{ nodeName: name, label }];
    }),
  };
}

/** The draft in n8n's format, laid out left to right. Only for a draft without problems. */
export function toN8nFlow(draft: N8nFlowDraft, timeZone: string): N8nFlowDefinition {
  const depths = measureDepths(draft);
  const rowsUsed = new Map<number, number>();
  const nodes = draft.nodes.map(({ name, type, typeVersion, parameters }) => {
    const depth = depths.get(name) ?? 0;
    const row = rowsUsed.get(depth) ?? 0;
    rowsUsed.set(depth, row + 1);
    return {
      id: randomUUID(),
      name,
      type,
      typeVersion,
      position: [depth * COLUMN_WIDTH, row * ROW_HEIGHT],
      parameters,
      ...(type === 'n8n-nodes-base.webhook' ? { webhookId: randomUUID() } : {}),
    };
  });
  const outputsByName = new Map<
    string,
    Array<Array<{ node: string; type: string; index: number }>>
  >();
  for (const { from, output, to, input } of draft.links) {
    const outputs = outputsByName.get(from) ?? [];
    while (outputs.length <= output) outputs.push([]);
    outputs[output]?.push({ node: to, type: 'main', index: input });
    outputsByName.set(from, outputs);
  }
  return {
    name: draft.name,
    nodes,
    connections: Object.fromEntries([...outputsByName].map(([name, main]) => [name, { main }])),
    settings: { executionOrder: 'v1', timezone: timeZone },
  };
}

/** Links between the start and each step it leads to; steps it never reaches are missing. */
function measureDepths(draft: N8nFlowDraft): Map<string, number> {
  const depths = new Map(
    draft.nodes
      .filter(({ type }) => catalogByType.get(type)?.isTrigger === true)
      .map(({ name }): [string, number] => [name, 0]),
  );
  // A Map also visits the entries added while looping over it.
  for (const [name, depth] of depths) {
    for (const { from, to } of draft.links) {
      if (from === name && !depths.has(to)) depths.set(to, depth + 1);
    }
  }
  return depths;
}
