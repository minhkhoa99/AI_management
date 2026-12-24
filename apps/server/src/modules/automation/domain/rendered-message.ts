import {
  type DeliveryActionConfig,
  emailAddressSchema,
  type EmailActionConfig,
  type HttpActionConfig,
  type YoutubeActionConfig,
  replacePlaceholders,
  SECRET_PREFIX,
  splitActionUrl,
} from '@aiteam/contracts';
import { ValidationError } from '../../../shared/errors/app-error';

export const EMAIL_RECIPIENT_LIMIT = 10;

export interface TextPair {
  name: string;
  value: string;
}

/**
 * What one item sends, frozen when the agent finished: the host and the secrets are not in it
 * (both are read from the action at the moment of sending). A secret is a marker between NUL
 * characters, which no agent value may contain, so an agent can never name a secret itself.
 */
export type RenderedMessage =
  | {
      kind: 'http';
      method: HttpActionConfig['method'];
      pathAndQuery: string;
      headers: TextPair[];
      body:
        | { kind: 'none' }
        | { kind: 'json'; value: unknown }
        | { kind: 'form'; fields: TextPair[] }
        | { kind: 'multipart'; fields: Array<TextPair & { fileField: string | null }> };
    }
  | { kind: 'email'; to: string[]; subject: string; text: string }
  | ({
      kind: 'youtube';
      title: string;
      description: string;
      tags: string[];
      // Frozen too: the visibility the user approved is the one that is sent.
    } & Pick<
      YoutubeActionConfig,
      'videoField' | 'privacyStatus' | 'containsSyntheticMedia' | 'madeForKids'
    >)
  | { kind: 'command' };

const SECRET_MARKER = /\0([a-z0-9_]+)\0/g;
const SECRET_MASK = '••••';

/** Throws a ValidationError the agent can act on when a value does not fit where it goes. */
export function renderMessage(
  config: DeliveryActionConfig,
  values: Readonly<Record<string, string>>,
): RenderedMessage {
  switch (config.kind) {
    case 'http':
      return renderHttpMessage(config, values);
    case 'email':
      return renderEmailMessage(config, values);
    case 'youtube':
      return renderYoutubeMessage(config, values);
    case 'command':
      return { kind: 'command' };
  }
}

/** Replaces the markers; an unknown secret (deleted since) refuses to send. */
export function revealSecrets(
  text: string,
  secrets: ReadonlyMap<string, string>,
  encode: (secret: string) => string = (secret) => secret,
): string {
  return text.replace(SECRET_MARKER, (_match, name: string) => {
    const secret = secrets.get(name);
    if (secret === undefined) {
      throw new ValidationError(`Hành động thiếu bí mật "${name}".`, {
        code: 'DELIVERY_SECRET_MISSING',
      });
    }
    return encode(secret);
  });
}

export function maskSecrets(text: string): string {
  return text.replace(SECRET_MARKER, SECRET_MASK);
}

/** Blanks out the secrets themselves in what a server or a script answered. */
export function maskSecretValues(text: string, secrets: ReadonlyMap<string, string>): string {
  let masked = text;
  for (const secret of secrets.values()) {
    for (const form of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]) {
      masked = masked.replaceAll(form, SECRET_MASK);
    }
  }
  return masked;
}

/** Applies `change` to every string inside a JSON value (not to the keys). */
export function mapJsonStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((entry) => mapJsonStrings(entry, change));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, mapJsonStrings(entry, change)]),
    );
  }
  return value;
}

/** ":" is common in tokens inside a path (Telegram) and always allowed there. */
export function encodeForUrl(value: string): string {
  return encodeURIComponent(value).replaceAll('%3A', ':');
}

function fillTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
  encode: (value: string) => string = (value) => value,
): string {
  return replacePlaceholders(template, (name) =>
    name.startsWith(SECRET_PREFIX)
      ? `\0${name.slice(SECRET_PREFIX.length)}\0`
      : encode(values[name] ?? ''),
  );
}

function renderHttpMessage(
  config: HttpActionConfig,
  values: Readonly<Record<string, string>>,
): RenderedMessage {
  const url = splitActionUrl(config.url);
  if (url === null) throw refuse('URL của hành động không hợp lệ.');
  const pathAndQuery = fillTemplate(url.pathAndQuery, values, encodeForUrl);
  // "." and ".." are not changed by encoding and would lead to another endpoint of the host.
  const path = pathAndQuery.split('?')[0] ?? '';
  if (path.split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment))) {
    throw refuse('Giá trị "." hoặc ".." không dùng được trong đường dẫn URL.');
  }
  return {
    kind: 'http',
    method: config.method,
    pathAndQuery,
    headers: config.headers.map((header) => ({
      name: header.name,
      value: requireHeaderText(fillTemplate(header.value, values), header.name),
    })),
    body: renderHttpBody(config, values),
  };
}

function renderHttpBody(
  config: HttpActionConfig,
  values: Readonly<Record<string, string>>,
): Extract<RenderedMessage, { kind: 'http' }>['body'] {
  const { body } = config;
  switch (body.kind) {
    case 'none':
      return { kind: 'none' };
    case 'json':
      return {
        kind: 'json',
        value: mapJsonStrings(JSON.parse(body.template), (text) => fillTemplate(text, values)),
      };
    case 'form':
      return {
        kind: 'form',
        fields: body.fields.map(({ name, value }) => ({
          name,
          value: fillTemplate(value, values),
        })),
      };
    case 'multipart':
      return {
        kind: 'multipart',
        fields: body.fields.map(({ name, value }) => {
          // A file field has no text value (see OutboxItem): the part is the file itself.
          const only = /^\{\{\s*([a-z0-9_]+)\s*\}\}$/.exec(value.trim())?.[1];
          const fileField = only !== undefined && !Object.hasOwn(values, only) ? only : null;
          return { name, value: fileField === null ? fillTemplate(value, values) : '', fileField };
        }),
      };
  }
}

function renderEmailMessage(
  config: EmailActionConfig,
  values: Readonly<Record<string, string>>,
): RenderedMessage {
  const to = fillTemplate(config.to, values)
    .split(/[,;]/)
    .map((address) => address.trim())
    .filter((address) => address !== '');
  if (to.length === 0) throw refuse('Thiếu người nhận email.');
  if (to.length > EMAIL_RECIPIENT_LIMIT) {
    throw refuse(`Tối đa ${EMAIL_RECIPIENT_LIMIT} người nhận mỗi email.`);
  }
  const wrong = to.find((address) => !emailAddressSchema.safeParse(address).success);
  if (wrong !== undefined) throw refuse(`Địa chỉ email không hợp lệ: ${wrong.slice(0, 100)}`);
  const subject = requireSingleLine(fillTemplate(config.subject, values), 'tiêu đề email').trim();
  if (subject === '') throw refuse('Tiêu đề email đang trống.');
  return { kind: 'email', to, subject, text: fillTemplate(config.body, values) };
}

const YOUTUBE_TITLE_LENGTH = 100;
const YOUTUBE_DESCRIPTION_BYTES = 5_000;
const YOUTUBE_TAGS_LENGTH = 500;

function renderYoutubeMessage(
  config: YoutubeActionConfig,
  values: Readonly<Record<string, string>>,
): RenderedMessage {
  const title = requireSingleLine(fillTemplate(config.title, values), 'tiêu đề video').trim();
  const description = fillTemplate(config.description, values).trim();
  const tags = fillTemplate(config.tags, values)
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
  if (title === '') throw refuse('Tiêu đề video đang trống.');
  if (title.length > YOUTUBE_TITLE_LENGTH) {
    throw refuse(`Tiêu đề video dài ${title.length} ký tự, tối đa ${YOUTUBE_TITLE_LENGTH}.`);
  }
  if (Buffer.byteLength(description) > YOUTUBE_DESCRIPTION_BYTES) {
    throw refuse(`Mô tả video dài quá ${YOUTUBE_DESCRIPTION_BYTES} byte.`);
  }
  if (/[<>]/.test(title + description + tags.join())) {
    throw refuse('Tiêu đề, mô tả và thẻ của video không được có ký tự < hoặc >.');
  }
  // As YouTube counts: separators, and quotes around a tag with spaces.
  const tagsLength = tags.reduce((sum, tag) => sum + tag.length + (tag.includes(' ') ? 3 : 1), 0);
  if (tagsLength > YOUTUBE_TAGS_LENGTH) throw refuse('Tổng độ dài các thẻ quá 500 ký tự.');
  const { videoField, privacyStatus, containsSyntheticMedia, madeForKids } = config;
  return {
    kind: 'youtube',
    title,
    description,
    tags,
    videoField,
    privacyStatus,
    containsSyntheticMedia,
    madeForKids,
  };
}

/** Only ASCII is safe in a header (NUL: the marker of a secret). */
function requireHeaderText(text: string, headerName: string): string {
  if (/[^\0\t\x20-\x7e]/.test(text)) {
    throw refuse(
      `Header ${headerName} chỉ nhận chữ không dấu, số và ký hiệu ASCII, không xuống dòng.`,
    );
  }
  return text;
}

function requireSingleLine(text: string, place: string): string {
  if (/[\r\n]/.test(text)) throw refuse(`Không được xuống dòng trong ${place}.`);
  return text;
}

function refuse(message: string): ValidationError {
  return new ValidationError(message, { code: 'DELIVERY_CONTENT_INVALID' });
}
