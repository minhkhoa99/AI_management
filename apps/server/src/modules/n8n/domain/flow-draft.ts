import { randomUUID } from 'node:crypto';
import {
  AITEAM_STEP_TYPE,
  aiteamStepParametersSchema,
  type N8nDraftNode,
  type N8nFlowDraft,
  type N8nFlowProposal,
} from '@aiteam/contracts';
import { buildHandoverNodes } from './handover-nodes';
import type { N8nFlowDefinition } from './n8n-flow';
import { AITEAM_STEP, type CatalogNode, N8N_NODE_CATALOG } from './n8n-node-catalog';

const catalogByType = new Map(
  [...N8N_NODE_CATALOG, AITEAM_STEP].map((known) => [known.type, known]),
);
const COLUMN_WIDTH = 240;
const ROW_HEIGHT = 160;

export interface DraftStepRules {
  savedStepIds: ReadonlySet<string>;
  /** While drafting; on n8n every step must be one of aiteam's. */
  allowsNewSteps: boolean;
}
const NO_STEPS: DraftStepRules = { savedStepIds: new Set(), allowsNewSteps: false };

/** The node that waits keeps the step's name, so expressions of later steps find the result. */
const nameHandingNode = (stepName: string) => `Giao: ${stepName}`;

/**
 * Why a draft cannot be created; empty when it can. Written for both the user and the AI that is
 * asked to correct it. n8n itself accepts nearly anything until a flow is turned on.
 */
export function findDraftProblems(
  draft: N8nFlowDraft,
  { savedStepIds, allowsNewSteps }: DraftStepRules = NO_STEPS,
): string[] {
  const problems: string[] = [];
  const knownByName = new Map<string, CatalogNode>();
  const names = new Set(draft.nodes.map(({ name }) => name));
  for (const node of draft.nodes) {
    const { name, type, typeVersion } = node;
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
    if (type !== AITEAM_STEP_TYPE) continue;
    if (names.has(nameHandingNode(name))) {
      problems.push(`Tên bước bị trùng: "${nameHandingNode(name)}".`);
    }
    const parameters = aiteamStepParametersSchema.safeParse(node.parameters);
    if (!parameters.success) {
      const [issue] = parameters.error.issues;
      problems.push(
        `Bước "${name}" có parameters sai ở ${issue?.path.join('.') ?? ''}: ${issue?.message ?? ''}.`,
      );
    } else if (typeof parameters.data.step === 'string') {
      if (!savedStepIds.has(parameters.data.step)) {
        problems.push(`Bước "${name}" trỏ tới bước việc không có trong aiteam.`);
      }
    } else if (!allowsNewSteps) {
      problems.push(`Bước "${name}" là bước việc mới: lưu nó trong aiteam trước.`);
    }
  }
  // The checks below would only repeat what an unknown step already causes.
  if (problems.length > 0) return problems;

  const starts = draft.nodes.filter(({ name }) => knownByName.get(name)?.isTrigger === true);
  if (starts.length !== 1) {
    problems.push(`Luồng phải có đúng một bước bắt đầu, hiện có ${starts.length}.`);
  }
  const inputsByName = new Map(
    draft.nodes.map((node) => [node.name, countInputs(node, knownByName.get(node.name))]),
  );
  for (const { from, output, to, input } of draft.links) {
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
    const inputs = inputsByName.get(to);
    if (inputs !== undefined && target?.isTrigger === false && input >= inputs) {
      problems.push(`Bước "${to}" chỉ có ${inputs} đầu vào, không có input ${input}.`);
    }
  }
  if (problems.length > 0) return problems;

  const depths = measureDepths(draft);
  for (const { name } of draft.nodes) {
    if (!depths.has(name)) problems.push(`Không có dây nào dẫn tới bước "${name}".`);
  }
  return problems;
}

/** A merge may ask for more inputs than usual. */
function countInputs({ parameters }: N8nDraftNode, known: CatalogNode | undefined): number {
  const usual = known?.inputs ?? 1;
  const asked = parameters.numberInputs;
  return usual > 1 && typeof asked === 'number' ? asked : usual;
}

/** What the user has to look at before creating the flow. */
export function describeDraft(draft: N8nFlowDraft): N8nFlowProposal {
  return {
    draft,
    nodesToReview: draft.nodes
      .filter(({ type }) => catalogByType.get(type)?.needsReview === true)
      .map(({ name }) => name),
    newSteps: draft.nodes.flatMap((node) => {
      const step = readAiteamStep(node)?.step;
      return step === undefined || typeof step === 'string' ? [] : [{ nodeName: node.name, step }];
    }),
    credentialsNeeded: draft.nodes.flatMap(({ name, type }) => {
      const label = catalogByType.get(type)?.credentialLabel ?? null;
      return label === null ? [] : [{ nodeName: name, label }];
    }),
  };
}

/** The draft in n8n's format, laid out left to right. Only for a draft without problems. */
export function toN8nFlow(shortDraft: N8nFlowDraft, timeZone: string): N8nFlowDefinition {
  const draft = expandAiteamSteps(shortDraft);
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

/** undefined: another kind of step, or one with wrong parameters. */
function readAiteamStep({ type, parameters }: N8nDraftNode) {
  return type === AITEAM_STEP_TYPE
    ? aiteamStepParametersSchema.safeParse(parameters).data
    : undefined;
}

/** Each step of aiteam becomes the node that hands over and the one that waits. */
function expandAiteamSteps(draft: N8nFlowDraft): N8nFlowDraft {
  const expanded = new Set<string>();
  const nodes = draft.nodes.flatMap((node) => {
    const parameters = readAiteamStep(node);
    if (parameters === undefined || typeof parameters.step !== 'string') return [node];
    expanded.add(node.name);
    const [give, wait] = buildHandoverNodes({
      stepId: parameters.step,
      stepName: node.name,
      inputExpression: parameters.input,
    });
    return [
      { ...give, name: nameHandingNode(node.name) },
      { ...wait, name: node.name },
    ];
  });
  return {
    ...draft,
    nodes,
    links: [
      ...draft.links.map((link) =>
        expanded.has(link.to) ? { ...link, to: nameHandingNode(link.to) } : link,
      ),
      ...[...expanded].map((name) => ({
        from: nameHandingNode(name),
        output: 0,
        to: name,
        input: 0,
      })),
    ],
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
