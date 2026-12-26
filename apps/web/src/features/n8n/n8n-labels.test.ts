import { N8N_REQUEST_STATUSES, N8N_RUN_STATUSES } from '@aiteam/contracts';
import { describe, expect, it } from 'vitest';
import {
  describeNextSteps,
  describeRequestStatus,
  describeRunStatus,
  describeSteps,
  putSavedStep,
} from './n8n-labels';

describe('describeRunStatus', () => {
  it('names every status', () => {
    expect(N8N_RUN_STATUSES.map(describeRunStatus)).toEqual([
      'Thành công',
      'Lỗi',
      'Đang chạy',
      'Đang chờ',
      'Đã huỷ',
      'Không rõ',
    ]);
  });
});

describe('describeRequestStatus', () => {
  it('names every status', () => {
    expect(N8N_REQUEST_STATUSES.map(describeRequestStatus)).toEqual([
      'Chờ tới lượt',
      'Đang làm',
      'Chờ bạn duyệt',
      'Đang trả kết quả',
      'Đã trả kết quả',
      'Đã bỏ',
    ]);
  });
});

describe('putSavedStep', () => {
  it('replaces only the step that was saved', () => {
    const step = { name: 'x', instructions: 'y', result: { kind: 'text' as const } };
    const node = (name: string) => ({
      name,
      type: 'aiteam.step',
      typeVersion: 1,
      parameters: { step, input: '={{ $json }}' },
    });
    const proposal = {
      draft: { name: 'Luồng', nodes: [node('A'), node('B')], links: [] },
      nodesToReview: [],
      newSteps: [
        { nodeName: 'A', step },
        { nodeName: 'B', step },
      ],
      credentialsNeeded: [],
    };
    const { draft, newSteps } = putSavedStep(proposal, 'A', 's-1');
    expect(newSteps).toEqual([{ nodeName: 'B', step }]);
    expect(draft.nodes).toEqual([
      { ...node('A'), parameters: { step: 's-1', input: '={{ $json }}' } },
      node('B'),
    ]);
  });
});

describe('describeSteps', () => {
  const steps = (count: number) => Array.from({ length: count }, (_, index) => `B${index + 1}`);

  it('shows five steps and counts the rest', () => {
    expect(describeSteps([])).toBe('Chưa có bước bắt đầu');
    expect(describeSteps(steps(5))).toBe('B1 → B2 → B3 → B4 → B5');
    expect(describeSteps(steps(8))).toBe('B1 → B2 → B3 → B4 → B5 … (+3 bước)');
  });
});

describe('describeNextSteps', () => {
  const node = (name: string, type: string) => ({
    name,
    type: `n8n-nodes-base.${type}`,
    typeVersion: 1,
    parameters: {},
  });
  const link = (from: string, output: number, to: string, input = 0) => ({
    from,
    output,
    to,
    input,
  });
  const nextOf = (type: string, links: ReturnType<typeof link>[]) =>
    describeNextSteps({ name: 'x', nodes: [node('A', type), node('Gộp', 'merge')], links }, 'A');

  it('says which branch leads where, whatever the order of the links', () => {
    expect(nextOf('if', [link('A', 1, 'Bỏ'), link('A', 0, 'Gửi')])).toBe('đúng: Gửi, sai: Bỏ');
    expect(nextOf('splitInBatches', [link('A', 0, 'Báo'), link('A', 1, 'Tải')])).toBe(
      'xong: Báo, từng lượt: Tải',
    );
    expect(nextOf('switch', [link('A', 0, 'B'), link('A', 2, 'C')])).toBe('nhánh 1: B, nhánh 3: C');
  });

  it('says which input of a merge a step feeds', () => {
    expect(nextOf('set', [link('A', 0, 'Gộp', 1)])).toBe('Gộp (đầu vào 2)');
    expect(nextOf('set', [link('A', 0, 'Gộp')])).toBe('Gộp (đầu vào 1)');
  });

  it('keeps a plain step plain', () => {
    expect(nextOf('set', [link('A', 0, 'B')])).toBe('B');
    expect(nextOf('set', [])).toBe('');
  });
});
