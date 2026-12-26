import { describe, expect, it } from 'vitest';
import { decideN8nStepRequestSchema, saveN8nStepRequestSchema } from './n8n-steps';
import { n8nResultFormatSchema } from './n8n-suggested-step';

const step = (changes: object) => ({
  name: 'Phân loại',
  instructions: 'Đọc email và phân loại.',
  result: { kind: 'text' },
  reviewPolicy: 'unattended',
  runner: { kind: 'answer', provider: 'claude_code' },
  ...changes,
});
const accepts = (changes: object) => saveN8nStepRequestSchema.safeParse(step(changes)).success;

describe('n8n step contracts', () => {
  it('lets an engine without tools work unattended', () => {
    expect(accepts({})).toBe(true);
    expect(
      accepts({ runner: { kind: 'answer', provider: 'custom_api', connectionId: 'c1' } }),
    ).toBe(true);
  });

  it.each(['codex', 'antigravity'])('makes %s wait for the user: it can read files', (provider) => {
    const runner = { kind: 'answer', provider };
    expect(accepts({ runner })).toBe(false);
    expect(accepts({ runner, reviewPolicy: 'final_review' })).toBe(true);
  });

  it('limits the work per day', () => {
    expect(saveN8nStepRequestSchema.parse(step({})).dailyLimit).toBe(20);
    expect(accepts({ dailyLimit: 200 })).toBe(true);
    expect(accepts({ dailyLimit: 0 })).toBe(false);
    expect(accepts({ dailyLimit: 201 })).toBe(false);
  });

  it('refuses result fields that repeat or name something of every object', () => {
    const fits = (...names: string[]) =>
      n8nResultFormatSchema.safeParse({
        kind: 'json',
        fields: names.map((name) => ({ name, type: 'text', required: true, description: '' })),
      }).success;
    expect(fits('nhom', 'uu_tien')).toBe(true);
    expect(fits()).toBe(false);
    expect(fits('nhom', 'nhom')).toBe(false);
    expect(fits('__proto__')).toBe(false);
    expect(fits('constructor')).toBe(false);
    expect(fits('có dấu')).toBe(false);
  });

  it('asks what to change when work is sent back', () => {
    const decides = (decision: string, note: string) =>
      decideN8nStepRequestSchema.safeParse({ decision, note }).success;
    expect(decides('redo', ' ')).toBe(false);
    expect(decides('redo', 'Ngắn hơn')).toBe(true);
    expect(decides('approve', '')).toBe(true);
    expect(decides('skip', '')).toBe(true);
  });
});
