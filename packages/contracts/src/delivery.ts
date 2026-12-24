import { z } from 'zod';
import { deliveryFieldKindSchema, deliveryStatusSchema } from './enumerations';
import { entityIdSchema } from './organization';

// Sending what a scheduled agent wrote (automation, part 2): actions the user configures once,
// and the items ("deliveries") each run sends through them.

export const DELIVERY_LIMIT = { min: 1, max: 50, default: 5 } as const;
export const DELIVERY_FIELD_LIMIT = 20;
/** Files an agent attaches, except the video of an upload action. */
export const DELIVERY_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const DELIVERY_ITEM_FILES_MAX_BYTES = 20 * 1024 * 1024;

/** `{{field}}` or `{{secret.name}}` inside a template. */
const PLACEHOLDER_PATTERN = /\{\{\s*([^{}]*?)\s*\}\}/g;
export const SECRET_PREFIX = 'secret.';

export function listPlaceholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[1] ?? '');
}

export function replacePlaceholders(
  template: string,
  resolvePlaceholder: (name: string) => string,
): string {
  return template.replace(PLACEHOLDER_PATTERN, (_match, name: string) => resolvePlaceholder(name));
}

const identifierSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, 'Tên chỉ gồm chữ thường không dấu, số và _, bắt đầu bằng chữ');

export const deliveryFieldSchema = z
  .object({
    name: identifierSchema,
    kind: deliveryFieldKindSchema,
    required: z.boolean(),
    /** What the agent should write there. */
    description: z.string().trim().max(300).default(''),
  })
  .strict();
export type DeliveryField = z.infer<typeof deliveryFieldSchema>;

/** The video of an upload action has its own limit. */
export const DELIVERY_VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** Secrets of a YouTube action. The second is stored by signing in, never typed or shown. */
export const YOUTUBE_CLIENT_SECRET = 'client_secret';
export const YOUTUBE_REFRESH_TOKEN = 'refresh_token';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const isLoopbackHost = (hostname: string) => LOOPBACK_HOSTNAMES.has(hostname);

/** Splits an action URL into its fixed origin and the part that may hold placeholders. */
export function splitActionUrl(url: string): { origin: string; pathAndQuery: string } | null {
  const match = /^(https?:\/\/[^/?#\s{}@]+)([/?][^#\s]*)?$/i.exec(url);
  const origin = match?.[1];
  if (origin === undefined || !URL.canParse(origin)) return null;
  const rest = match?.[2] ?? '/';
  return { origin: new URL(origin).origin, pathAndQuery: rest.startsWith('?') ? `/${rest}` : rest };
}

const actionUrlSchema = z
  .string()
  .trim()
  .max(1_000)
  .refine((url) => {
    const parts = splitActionUrl(url);
    if (parts === null) return false;
    const { protocol, hostname } = new URL(parts.origin);
    return protocol === 'https:' || isLoopbackHost(hostname);
  }, 'URL phải dùng https (http chỉ cho localhost); máy chủ không được chứa {{…}} hay tài khoản');

/** Set by the platform, or able to change where the request goes. */
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'expect',
  'upgrade',
]);
const templatePairSchema = z
  .object({ name: z.string().trim().min(1).max(200), value: z.string().max(4_000) })
  .strict();
const headerSchema = templatePairSchema.refine(
  ({ name, value }) =>
    /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) &&
    !FORBIDDEN_HEADERS.has(name.toLowerCase()) &&
    /^[\t\x20-\x7e]*$/.test(value),
  'Header không hợp lệ (chỉ chữ không dấu) hoặc do nền tảng tự đặt',
);

const httpBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  /** JSON text; placeholders are replaced inside string values only. */
  z
    .object({
      kind: z.literal('json'),
      template: z
        .string()
        .max(20_000)
        .refine((text) => {
          try {
            JSON.parse(text);
            return true;
          } catch {
            return false;
          }
        }, 'Thân JSON không hợp lệ (đặt {{…}} trong dấu nháy)'),
    })
    .strict(),
  z.object({ kind: z.literal('form'), fields: z.array(templatePairSchema).max(50) }).strict(),
  /** A value that is exactly one file field becomes a file part. */
  z.object({ kind: z.literal('multipart'), fields: z.array(templatePairSchema).max(50) }).strict(),
]);

export const emailAddressSchema = z.string().trim().max(254).email('Địa chỉ email không hợp lệ');

const emailConfigSchema = z
  .object({
    kind: z.literal('email'),
    host: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{1,253}$/, 'Tên máy chủ SMTP không hợp lệ'),
    port: z.number().int().min(1).max(65_535),
    /** `none` only for a mail relay on this machine. */
    security: z.enum(['tls', 'starttls', 'none']),
    /** Empty: no sign-in. The password is the secret `password`. */
    username: z.string().trim().max(254),
    from: emailAddressSchema,
    fromName: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\r\n]*$/)
      .default(''),
    to: z.string().trim().min(1, 'Nhập mẫu người nhận').max(500),
    subject: z.string().trim().min(1, 'Nhập mẫu tiêu đề').max(500),
    body: z.string().min(1, 'Nhập mẫu nội dung').max(20_000),
  })
  .strict()
  .refine((config) => config.security !== 'none' || isLoopbackHost(config.host), {
    message: 'Phải dùng TLS hoặc STARTTLS (không mã hoá chỉ cho localhost)',
    path: ['security'],
  });

export const deliveryActionConfigSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('http'),
      method: z.enum(['POST', 'PUT', 'PATCH', 'GET']),
      url: actionUrlSchema,
      headers: z.array(headerSchema).max(20),
      body: httpBodySchema,
    })
    .strict()
    .refine((config) => config.method !== 'GET' || config.body.kind === 'none', {
      message: 'GET không có thân',
      path: ['body'],
    }),
  emailConfigSchema,
  z
    .object({
      kind: z.literal('command'),
      /** Runs through the shell; the item arrives as JSON on stdin, never in the command. */
      command: z.string().trim().min(1, 'Nhập lệnh').max(1_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('youtube'),
      clientId: z
        .string()
        .trim()
        .regex(
          /^[\w.-]{1,200}\.apps\.googleusercontent\.com$/,
          'Client ID của Google không hợp lệ',
        ),
      /** The file field that holds the video. */
      videoField: identifierSchema,
      title: z.string().trim().min(1, 'Nhập mẫu tiêu đề').max(500),
      description: z.string().max(5_000),
      /** Comma separated. */
      tags: z.string().max(1_000),
      privacyStatus: z.enum(['private', 'unlisted', 'public']),
      containsSyntheticMedia: z.boolean(),
      madeForKids: z.boolean(),
    })
    .strict(),
]);
export type YoutubeActionConfig = Extract<DeliveryActionConfig, { kind: 'youtube' }>;
export type DeliveryActionConfig = z.infer<typeof deliveryActionConfigSchema>;
export type HttpActionConfig = Extract<DeliveryActionConfig, { kind: 'http' }>;
export type EmailActionConfig = Extract<DeliveryActionConfig, { kind: 'email' }>;

/** Templates that only take text; a multipart value may also be one file field. */
function listTextTemplates(config: DeliveryActionConfig): string[] {
  switch (config.kind) {
    case 'http':
      return [
        config.url,
        ...config.headers.map((header) => header.value),
        ...(config.body.kind === 'json' ? [config.body.template] : []),
        ...(config.body.kind === 'form' ? config.body.fields.map((pair) => pair.value) : []),
      ];
    case 'email':
      return [config.to, config.subject, config.body];
    case 'youtube':
      return [config.title, config.description, config.tags];
    case 'command':
      return [];
  }
}

export const saveDeliveryActionRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Nhập tên hành động').max(100),
    config: deliveryActionConfigSchema,
    fields: z
      .array(deliveryFieldSchema)
      .min(1, 'Cần ít nhất một trường dữ liệu')
      .max(DELIVERY_FIELD_LIMIT),
    /** Items with equal values here are sent once; empty: the whole content decides. */
    dedupeFields: z.array(identifierSchema).max(DELIVERY_FIELD_LIMIT),
    /** Without `value` the stored one is kept. Secrets left out are deleted. */
    secrets: z
      .array(
        z
          .object({
            name: identifierSchema,
            value: z
              .string()
              .min(1)
              .max(4_000)
              // eslint-disable-next-line no-control-regex -- control characters are the point.
              .regex(/^[^\x00-\x1f\x7f]*$/, 'Bí mật không được có xuống dòng')
              .optional(),
          })
          .strict(),
      )
      .max(10),
  })
  .strict()
  .superRefine((request, context) => {
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    const fieldByName = new Map(request.fields.map((field) => [field.name, field]));
    const secretNames = new Set(request.secrets.map((secret) => secret.name));
    if (fieldByName.size !== request.fields.length) refuse('fields', 'Tên trường bị lặp');
    if (secretNames.size !== request.secrets.length) refuse('secrets', 'Tên bí mật bị lặp');
    for (const name of request.dedupeFields) {
      const field = fieldByName.get(name);
      if (field?.kind !== 'text' || !field.required) {
        refuse('dedupeFields', `Khoá chống trùng "${name}" phải là trường chữ bắt buộc`);
      }
    }
    const assertKnown = (template: string, allowsFile: boolean) => {
      for (const name of listPlaceholders(template)) {
        if (name.startsWith(SECRET_PREFIX)) {
          if (request.config.kind === 'email' || request.config.kind === 'youtube') {
            refuse('config', 'Mẫu nội dung không được chứa bí mật');
          } else if (!secretNames.has(name.slice(SECRET_PREFIX.length))) {
            refuse('config', `Chưa khai báo bí mật cho {{${name}}}`);
          }
        } else if (!fieldByName.has(name)) {
          refuse('config', `Chưa khai báo trường cho {{${name}}}`);
        } else if (!allowsFile && fieldByName.get(name)?.kind === 'file') {
          refuse('config', `Trường file {{${name}}} chỉ dùng được trong thân multipart`);
        }
      }
    };
    for (const template of listTextTemplates(request.config)) assertKnown(template, false);
    if (request.config.kind === 'http' && request.config.body.kind === 'multipart') {
      for (const { value } of request.config.body.fields) {
        assertKnown(value, /^\{\{[^{}]*\}\}$/.test(value.trim()));
      }
    }
    if (request.config.kind === 'youtube') {
      const { videoField } = request.config;
      const files = request.fields.filter((field) => field.kind === 'file');
      if (files.length !== 1 || files[0]?.name !== videoField || !files[0].required) {
        refuse('fields', 'Hành động YouTube cần đúng một trường file bắt buộc: video');
      }
      if ([...secretNames].join() !== YOUTUBE_CLIENT_SECRET) {
        refuse('secrets', 'Nhập Client secret của Google');
      }
    }
    if (
      request.config.kind === 'email' &&
      (request.config.username !== '') !== secretNames.has('password')
    ) {
      refuse('secrets', 'Tài khoản SMTP và mật khẩu (bí mật "password") phải đi cùng nhau');
    }
  });
export type SaveDeliveryActionRequest = z.infer<typeof saveDeliveryActionRequestSchema>;

export const deliveryActionSchema = z.object({
  id: entityIdSchema,
  name: z.string(),
  config: deliveryActionConfigSchema,
  fields: z.array(deliveryFieldSchema),
  dedupeFields: z.array(z.string()),
  /** Something was sent already: the duplicate key can no longer change. */
  dedupeLocked: z.boolean(),
  secrets: z.array(z.object({ name: z.string(), hint: z.string().nullable() })),
  /** YouTube: the connected channel; null: not connected (or another kind). */
  accountLabel: z.string().nullable(),
  /** Titles of the schedules that send through it. */
  usedBy: z.array(z.string()),
});
export type DeliveryAction = z.infer<typeof deliveryActionSchema>;
export const deliveryActionListSchema = z.array(deliveryActionSchema);

/** Page of Google to open to connect a channel. */
export const connectionStartSchema = z.object({ signInUrl: z.string().url() });
export type ConnectionStart = z.infer<typeof connectionStartSchema>;

/** What a schedule sends when its task succeeds. */
export const scheduleDeliverySchema = z
  .object({
    actionId: entityIdSchema,
    /** Items sent per run at most; the rest is skipped. */
    limit: z.number().int().min(DELIVERY_LIMIT.min).max(DELIVERY_LIMIT.max),
  })
  .strict();
export type ScheduleDelivery = z.infer<typeof scheduleDeliverySchema>;

export const deliverySchema = z.object({
  id: entityIdSchema,
  actionId: entityIdSchema,
  actionName: z.string(),
  status: deliveryStatusSchema,
  /** A draft that will be skipped: the same thing was sent, or is further up in this run. */
  isDuplicate: z.boolean(),
  /** Exactly what is sent, line by line; secrets are masked. */
  preview: z.array(z.object({ label: z.string(), text: z.string() })),
  files: z.array(z.object({ field: z.string(), fileName: z.string(), size: z.number() })),
  /** The other side's answer, or why it was not sent. */
  detail: z.string().nullable(),
  attempts: z.number().int(),
  retryAfter: z.string().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
});
export type Delivery = z.infer<typeof deliverySchema>;
export const deliveryListSchema = z.array(deliverySchema);

/** The user's answer for an item the platform will not send again by itself. */
export const resolveDeliveryRequestSchema = z
  .object({ resolution: z.enum(['mark_sent', 'send_again']) })
  .strict();
export type ResolveDeliveryRequest = z.infer<typeof resolveDeliveryRequestSchema>;
