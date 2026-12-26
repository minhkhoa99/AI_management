/** A flow in n8n's own format, as its API takes it. */
export interface N8nFlowDefinition {
  name: string;
  nodes: unknown[];
  connections: Record<string, unknown>;
  settings: Record<string, unknown>;
}

export interface N8nFlowNode {
  name: string;
  type: string;
  disabled?: boolean | undefined;
}

/** n8n's `connections`: per step and kind of output, the steps each output leads to. */
export type N8nFlowConnections = Record<
  string,
  { main?: ReadonlyArray<ReadonlyArray<{ node: string }> | null> | undefined }
>;

const isTrigger = ({ type }: N8nFlowNode) => /(trigger|\.webhook)$/i.test(type);

/** Names of the enabled steps a flow goes through, nearest to its triggers first. */
export function listStepNames(
  nodes: readonly N8nFlowNode[],
  connections: N8nFlowConnections,
): string[] {
  const nodesByName = new Map(nodes.map((node) => [node.name, node]));
  const linksByName = new Map(Object.entries(connections));
  // A Set keeps insertion order and also visits what is added while looping over it.
  const reached = new Set(nodes.filter(isTrigger).map(({ name }) => name));
  for (const name of reached) {
    for (const output of linksByName.get(name)?.main ?? []) {
      for (const { node } of output ?? []) if (nodesByName.has(node)) reached.add(node);
    }
  }
  return [...reached].filter((name) => nodesByName.get(name)?.disabled !== true);
}
