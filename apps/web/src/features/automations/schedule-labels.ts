import type {
  DeliveryActionKind,
  DeliveryStatus,
  Schedule,
  ScheduleRun,
  ScheduleTiming,
} from '@aiteam/contracts';

/** Monday first; values are Date.getDay(). */
export const WEEKDAY_OPTIONS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 0, label: 'CN' },
] as const;

export const RUN_TRIGGER_LABELS: Record<ScheduleRun['trigger'], string> = {
  scheduled: 'Đúng giờ',
  catch_up: 'Chạy bù',
  manual: 'Chạy ngay',
};

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  draft: 'chờ task xong',
  pending: 'chờ gửi',
  sending: 'đang gửi',
  sent: 'đã gửi',
  unknown: 'cần kiểm tra',
  failed: 'chưa gửi được',
  skipped: 'bỏ qua',
  trial: 'chạy thử',
};

export const ACTION_KIND_LABELS: Record<DeliveryActionKind, string> = {
  http: 'Gọi HTTP',
  email: 'Email (SMTP)',
  youtube: 'Video YouTube',
  command: 'Lệnh trên máy',
};

export function describeTiming(timing: ScheduleTiming): string {
  switch (timing.kind) {
    case 'every_hours':
      return `Mỗi ${timing.everyHours} giờ, từ ${timing.startTime}`;
    case 'daily':
      return `Hằng ngày lúc ${timing.time}`;
    case 'weekly':
      return `${WEEKDAY_OPTIONS.filter((day) => timing.weekdays.includes(day.value))
        .map((day) => day.label)
        .join(', ')} lúc ${timing.time}`;
  }
}

export function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString('vi', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeNextRun(schedule: Schedule): string {
  if (schedule.nextDueAt === null) return 'Đang tắt';
  if (Date.parse(schedule.nextDueAt) > Date.now()) {
    return `Lần tới: ${formatMoment(schedule.nextDueAt)}`;
  }
  return schedule.hasUnfinishedRun ? 'Đã đến giờ, chờ lần trước xong' : 'Đã đến giờ';
}
