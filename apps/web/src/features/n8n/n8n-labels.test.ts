import { N8N_RUN_STATUSES } from '@aiteam/contracts';
import { describe, expect, it } from 'vitest';
import { describeRunStatus, describeSteps } from './n8n-labels';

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

describe('describeSteps', () => {
  const steps = (count: number) => Array.from({ length: count }, (_, index) => `B${index + 1}`);

  it('shows five steps and counts the rest', () => {
    expect(describeSteps([])).toBe('Chưa có bước bắt đầu');
    expect(describeSteps(steps(5))).toBe('B1 → B2 → B3 → B4 → B5');
    expect(describeSteps(steps(8))).toBe('B1 → B2 → B3 → B4 → B5 … (+3 bước)');
  });
});
