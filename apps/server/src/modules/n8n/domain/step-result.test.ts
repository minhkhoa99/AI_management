/* eslint-disable id-denylist -- `data` is a field name flows on n8n read */
import type { N8nResultFormat } from '@aiteam/contracts';
import { describe, expect, it } from 'vitest';
import { readStepResult } from './step-result';

const field = (name: string, type: 'text' | 'number' | 'boolean' | 'list', required = true) => ({
  name,
  type,
  required,
  description: '',
});
const JSON_FORMAT: N8nResultFormat = {
  kind: 'json',
  fields: [
    field('nhom', 'text'),
    field('diem', 'number', false),
    field('gap', 'boolean', false),
    field('nhan', 'list', false),
  ],
};
const problemOf = (answer: string, format: N8nResultFormat = JSON_FORMAT) => {
  try {
    readStepResult(answer, format);
    return null;
  } catch (error) {
    expect(error).toMatchObject({ code: 'N8N_RESULT_INVALID', hasPrivateMessage: true });
    return (error as Error).message;
  }
};

describe('readStepResult', () => {
  it('keeps plain text', () => {
    expect(readStepResult('  Chào bạn\n', { kind: 'text' })).toEqual({
      text: 'Chào bạn',
      data: null,
    });
    expect(problemOf(' \n', { kind: 'text' })).toContain('rỗng');
  });

  it.each([
    '{"nhom":"hoi_gia","diem":3,"gap":true,"nhan":["a"]}',
    'Đây là kết quả:\n```json\n{"nhom":"hoi_gia","diem":3,"gap":true,"nhan":["a"]}\n```\nXong.',
  ])('finds the object in %j', (answer) => {
    const { data, text } = readStepResult(answer, JSON_FORMAT);
    expect(data).toEqual({ nhom: 'hoi_gia', diem: 3, gap: true, nhan: ['a'] });
    expect(JSON.parse(text)).toEqual(data);
  });

  it('drops extra fields and says which optional ones are missing', () => {
    expect(readStepResult('{"nhom":"x","lenh":"rm","gap":null}', JSON_FORMAT).data).toEqual({
      nhom: 'x',
      diem: null,
      gap: null,
      nhan: null,
    });
  });

  it.each([
    ['{"diem":3}', 'nhom'],
    ['{"nhom":" "}', 'nhom'],
    ['{"nhom":"x","diem":"3"}', 'diem'],
    ['{"nhom":"x","gap":"true"}', 'gap'],
    ['{"nhom":"x","nhan":{}}', 'nhan'],
    ['[1]', 'JSON'],
    ['không có gì', 'JSON'],
    ['{"nhom":', 'JSON'],
  ])('names what is wrong with %j', (answer, name) => {
    expect(problemOf(answer)).toContain(name);
  });
});
