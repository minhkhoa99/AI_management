/* eslint-disable id-denylist -- `data` is a field name flows on n8n read */
import {
  N8N_STEP_LIMITS,
  type N8nResultField,
  type N8nResultFormat,
  type N8nStepResult,
} from '@aiteam/contracts';
import { ValidationError } from '../../../shared/errors/app-error';

export const RESULT_INVALID = 'N8N_RESULT_INVALID';
/** Room for "ok" and the task code around the result. */
const ENVELOPE_BYTES = 200;

/** Takes the result out of an answer; the error says what to correct. */
export function readStepResult(answer: string, format: N8nResultFormat): N8nStepResult {
  const text = answer.trim();
  if (text === '') throw invalidResult('Câu trả lời rỗng.');
  if (format.kind === 'text') return { text, data: null };
  // The object may stand between sentences or in a code fence.
  const content = parseJson(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const fields = readResultFields(content, format.fields);
  return { text: JSON.stringify(fields, null, 2), data: fields };
}

/** The result.json an agent wrote: {"text": string, "data"?: object}. */
export function readResultFile(content: string, format: N8nResultFormat): N8nStepResult {
  const file = parseJson(content.replace(/^\uFEFF/, ''));
  if (typeof file !== 'object' || file === null) {
    throw invalidResult('Kết quả phải là một đối tượng JSON.');
  }
  const { text, data } = file as { text?: unknown; data?: unknown };
  const givenText = typeof text === 'string' ? text.trim() : '';
  let result: N8nStepResult;
  if (format.kind === 'text') {
    if (givenText === '') throw invalidResult('Thiếu "text": nội dung kết quả, dạng chữ.');
    result = { text: givenText, data: null };
  } else {
    const fields = readResultFields(data, format.fields);
    result = { text: givenText === '' ? JSON.stringify(fields, null, 2) : givenText, data: fields };
  }
  if (Buffer.byteLength(JSON.stringify(result)) > N8N_STEP_LIMITS.resultBytes - ENVELOPE_BYTES) {
    throw invalidResult('Kết quả quá 1 MB.');
  }
  return result;
}

/** Only the described fields are kept; an optional one that is missing becomes null. */
export function readResultFields(
  content: unknown,
  fields: readonly N8nResultField[],
): Record<string, unknown> {
  if (typeof content !== 'object' || content === null || Array.isArray(content)) {
    throw invalidResult('Kết quả phải là một đối tượng JSON.');
  }
  const given = new Map(Object.entries(content));
  const problems: string[] = [];
  const kept = fields.map((field): [string, unknown] => {
    const value = given.get(field.name) ?? null;
    const isBlank = value === null || (typeof value === 'string' && value.trim() === '');
    if (isBlank ? field.required : !FIELD_CHECKS[field.type](value)) {
      problems.push(
        isBlank
          ? `Thiếu trường "${field.name}".`
          : `Trường "${field.name}" phải là ${FIELD_TYPE_LABELS[field.type]}.`,
      );
    }
    return [field.name, value];
  });
  if (problems.length > 0) throw invalidResult(problems.join(' '));
  return Object.fromEntries(kept);
}

export const FIELD_TYPE_LABELS: Record<N8nResultField['type'], string> = {
  text: 'chữ',
  number: 'số',
  boolean: 'true hoặc false',
  list: 'mảng',
};

const FIELD_CHECKS: Record<N8nResultField['type'], (value: unknown) => boolean> = {
  text: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number',
  boolean: (value) => typeof value === 'boolean',
  list: (value) => Array.isArray(value),
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidResult('Kết quả phải là một đối tượng JSON hợp lệ.');
  }
}

/** Quotes field names of the user and is sent back to the AI: never into the log. */
export function invalidResult(message: string): ValidationError {
  return new ValidationError(message, { code: RESULT_INVALID, hasPrivateMessage: true });
}
