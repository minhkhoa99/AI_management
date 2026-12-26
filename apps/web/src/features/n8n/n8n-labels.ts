import type {
  N8nFlowDraft,
  N8nFlowProposal,
  N8nRequestStatus,
  N8nRunStatus,
} from '@aiteam/contracts';

const RUN_STATUS_LABELS: Record<N8nRunStatus, string> = {
  success: 'Thành công',
  error: 'Lỗi',
  running: 'Đang chạy',
  waiting: 'Đang chờ',
  canceled: 'Đã huỷ',
  unknown: 'Không rõ',
};
const REQUEST_STATUS_LABELS: Record<N8nRequestStatus, string> = {
  received: 'Chờ tới lượt',
  working: 'Đang làm',
  waiting_approval: 'Chờ bạn duyệt',
  returning: 'Đang trả kết quả',
  returned: 'Đã trả kết quả',
  abandoned: 'Đã bỏ',
};
const SHOWN_STEPS = 5;

export function describeRunStatus(status: N8nRunStatus): string {
  return RUN_STATUS_LABELS[status];
}

export function describeRequestStatus(status: N8nRequestStatus): string {
  return REQUEST_STATUS_LABELS[status];
}

export function describeSteps(stepNames: readonly string[]): string {
  if (stepNames.length === 0) return 'Chưa có bước bắt đầu';
  const shown = stepNames.slice(0, SHOWN_STEPS).join(' → ');
  const hiddenCount = stepNames.length - SHOWN_STEPS;
  return hiddenCount > 0 ? `${shown} … (+${hiddenCount} bước)` : shown;
}

/** What n8n calls the numbered outputs of its branching steps. */
const OUTPUT_LABELS: Record<string, readonly string[]> = {
  'n8n-nodes-base.if': ['đúng', 'sai'],
  'n8n-nodes-base.splitInBatches': ['xong', 'từng lượt'],
};
const MERGE_TYPE = 'n8n-nodes-base.merge';

/** Where a step leads, with the branch or merge input written out; '' for a last step. */
export function describeNextSteps({ nodes, links }: N8nFlowDraft, stepName: string): string {
  const typeOf = (name: string) => nodes.find((node) => node.name === name)?.type ?? '';
  const type = typeOf(stepName);
  return links
    .filter(({ from }) => from === stepName)
    .toSorted((left, right) => left.output - right.output)
    .map(({ output, to, input }) => {
      const isBranch = type === 'n8n-nodes-base.switch' || output > 0;
      const branch =
        OUTPUT_LABELS[type]?.[output] ?? (isBranch ? `nhánh ${output + 1}` : undefined);
      const target = typeOf(to) === MERGE_TYPE || input > 0 ? `${to} (đầu vào ${input + 1})` : to;
      return branch === undefined ? target : `${branch}: ${target}`;
    })
    .join(', ');
}

/** The proposal once the user saved the new step of one node. */
export function putSavedStep(
  proposal: N8nFlowProposal,
  nodeName: string,
  stepId: string,
): N8nFlowProposal {
  return {
    ...proposal,
    newSteps: proposal.newSteps.filter((newStep) => newStep.nodeName !== nodeName),
    draft: {
      ...proposal.draft,
      nodes: proposal.draft.nodes.map((node) =>
        node.name === nodeName
          ? { ...node, parameters: { ...node.parameters, step: stepId } }
          : node,
      ),
    },
  };
}
