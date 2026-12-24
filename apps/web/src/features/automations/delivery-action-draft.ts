import type { DeliveryAction, DeliveryActionConfig, DeliveryField } from '@aiteam/contracts';

type HttpConfig = Extract<DeliveryActionConfig, { kind: 'http' }>;
type Pairs = HttpConfig['headers'];

const DEFAULT_FIELDS: Record<DeliveryActionConfig['kind'], DeliveryField[]> = {
  http: [{ name: 'noi_dung', kind: 'text', required: true, description: 'Nội dung bài đăng' }],
  email: [
    { name: 'email', kind: 'text', required: true, description: 'Email người nhận' },
    { name: 'tieu_de', kind: 'text', required: true, description: 'Tiêu đề email' },
    { name: 'noi_dung', kind: 'text', required: true, description: 'Nội dung email' },
    { name: 'dinh_kem', kind: 'file', required: false, description: 'File đính kèm, vd. CV PDF' },
  ],
  youtube: [
    { name: 'video', kind: 'file', required: true, description: 'File video đã dựng xong (mp4)' },
    { name: 'tieu_de', kind: 'text', required: true, description: 'Tiêu đề, tối đa 100 ký tự' },
    { name: 'mo_ta', kind: 'text', required: true, description: 'Mô tả video' },
    { name: 'the', kind: 'text', required: false, description: 'Các thẻ, cách nhau dấu phẩy' },
  ],
  command: [{ name: 'noi_dung', kind: 'text', required: true, description: 'Nội dung cần gửi' }],
};

const DEFAULT_CONFIGS: { [Kind in DeliveryActionConfig['kind']]: DeliveryActionConfig } = {
  http: {
    kind: 'http',
    method: 'POST',
    url: '',
    headers: [],
    body: { kind: 'json', template: '{ "text": "{{noi_dung}}" }' },
  },
  email: {
    kind: 'email',
    host: '',
    port: 465,
    security: 'tls',
    username: '',
    from: '',
    fromName: '',
    to: '{{email}}',
    subject: '{{tieu_de}}',
    body: '{{noi_dung}}',
  },
  youtube: {
    kind: 'youtube',
    clientId: '',
    videoField: 'video',
    title: '{{tieu_de}}',
    description: '{{mo_ta}}',
    tags: '{{the}}',
    privacyStatus: 'private',
    containsSyntheticMedia: true,
    madeForKids: false,
  },
  command: { kind: 'command', command: '' },
};

/** Starting values of the form for a new action. */
export const startDraft = (kind: DeliveryActionConfig['kind']) => ({
  config: DEFAULT_CONFIGS[kind],
  fields: DEFAULT_FIELDS[kind],
  dedupeFields: kind === 'email' ? ['email'] : kind === 'youtube' ? ['tieu_de'] : [],
});

export interface SecretDraft {
  name: string;
  /** Empty for a stored secret: keep it. */
  value: string;
  hint: string | null;
  isStored: boolean;
}

/** Short secrets have no hint: nothing of them is ever shown. */
export const describeSecretValue = (secret: SecretDraft | undefined): string =>
  secret?.isStored === true
    ? `Đã lưu ${secret.hint === null ? '••••' : `••••${secret.hint}`}, bỏ trống để giữ`
    : 'Giá trị';

export const listStoredSecrets = (action: DeliveryAction | null): SecretDraft[] =>
  (action?.secrets ?? []).map(({ name, hint }) => ({ name, value: '', hint, isStored: true }));

/** One "name: value" per line, as headers are usually written. */
export const formatPairs = (pairs: Pairs): string =>
  pairs.map(({ name, value }) => `${name}: ${value}`).join('\n');

export function parsePairs(text: string): Pairs {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const colon = line.indexOf(':');
      return colon === -1
        ? { name: line.trim(), value: '' }
        : { name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() };
    });
}
