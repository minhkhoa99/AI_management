import type { N8nRunStatus } from '@aiteam/contracts';

const RUN_STATUS_LABELS: Record<N8nRunStatus, string> = {
  success: 'Thành công',
  error: 'Lỗi',
  running: 'Đang chạy',
  waiting: 'Đang chờ',
  canceled: 'Đã huỷ',
  unknown: 'Không rõ',
};
const SHOWN_STEPS = 5;

export function describeRunStatus(status: N8nRunStatus): string {
  return RUN_STATUS_LABELS[status];
}

export function describeSteps(stepNames: readonly string[]): string {
  if (stepNames.length === 0) return 'Chưa có bước bắt đầu';
  const shown = stepNames.slice(0, SHOWN_STEPS).join(' → ');
  const hiddenCount = stepNames.length - SHOWN_STEPS;
  return hiddenCount > 0 ? `${shown} … (+${hiddenCount} bước)` : shown;
}
