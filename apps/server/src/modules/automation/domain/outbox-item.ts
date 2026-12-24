import { createHash } from 'node:crypto';
import type { DeliveryField } from '@aiteam/contracts';
import { z } from 'zod';
import { ValidationError } from '../../../shared/errors/app-error';

export const OUTBOX_ITEMS_LIMIT = 200;
const TEXT_VALUE_MAX_LENGTH = 20_000;

const outboxFileSchema = z
  .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
  .max(OUTBOX_ITEMS_LIMIT);

/** One thing to send, as the agent wrote it. Optional fields left out are "" (text) or absent. */
export interface OutboxItem {
  texts: Record<string, string>;
  /** Field → path the agent gave (untrusted). */
  filePaths: Record<string, string>;
}

/** Reads items.json. Throws a ValidationError worded for the agent. */
export function parseOutboxItems(content: string, fields: readonly DeliveryField[]): OutboxItem[] {
  let json: unknown;
  try {
    json = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw refuse(`items.json không phải JSON hợp lệ (${(error as Error).message.slice(0, 200)}).`);
  }
  const parsed = outboxFileSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw refuse(
      `items.json phải là một mảng tối đa ${OUTBOX_ITEMS_LIMIT} object phẳng (lỗi ở ${issue?.path.join('.') || 'gốc'}: ${issue?.message ?? ''}).`,
    );
  }
  return parsed.data.map((entry, index) => readItem(entry, fields, `Mục ${index + 1}`));
}

function readItem(
  entry: Record<string, string | number | boolean | null>,
  fields: readonly DeliveryField[],
  label: string,
): OutboxItem {
  const unknownName = Object.keys(entry).find((name) => !fields.some((f) => f.name === name));
  if (unknownName !== undefined) {
    throw refuse(`${label} có trường lạ "${unknownName.slice(0, 60)}".`);
  }
  const item: OutboxItem = { texts: {}, filePaths: {} };
  for (const field of fields) {
    // Own properties only: a field may be called like something every object has.
    const raw = Object.hasOwn(entry, field.name) ? entry[field.name] : null;
    const value = raw === null || raw === undefined ? '' : String(raw);
    if (field.required && value.trim() === '') {
      throw refuse(`${label} thiếu trường bắt buộc "${field.name}".`);
    }
    if (value.includes('\0')) throw refuse(`${label}: "${field.name}" có ký tự không hợp lệ.`);
    if (value.length > TEXT_VALUE_MAX_LENGTH) {
      throw refuse(`${label}: "${field.name}" dài quá ${TEXT_VALUE_MAX_LENGTH} ký tự.`);
    }
    if (field.kind === 'text') item.texts[field.name] = value;
    else if (value.trim() !== '') item.filePaths[field.name] = value.trim();
  }
  return item;
}

/**
 * Items with the same key are the same thing. Without chosen fields the whole content decides,
 * files included.
 */
export function buildDedupeKey(
  dedupeFields: readonly string[],
  texts: Readonly<Record<string, string>>,
  files: ReadonlyArray<{ field: string; sha256: string }>,
): string {
  const parts =
    dedupeFields.length > 0
      ? [...dedupeFields].sort().map((name) => [name, normaliseForKey(texts[name] ?? '')])
      : [
          // Values without their names, empty ones left out: renaming a field or adding an
          // optional one must not make old content look new.
          ...Object.values(texts)
            .map(normaliseForKey)
            .filter((value) => value !== '')
            .sort(),
          ...files.map((file) => file.sha256).sort(),
        ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function normaliseForKey(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function refuse(message: string): ValidationError {
  return new ValidationError(message, { code: 'OUTBOX_INVALID' });
}
