import { describe, expect, it } from 'vitest';
import { readHandover, type WaitingRun } from './handover';

const BASE = 'http://localhost:5678';
const item = (changes: object = {}) => ({
  aiteam: { version: 1, stepId: 'buoc' },
  input: 'Email của khách',
  resumeUrl: `${BASE}/webhook-waiting/7?signature=abc`,
  ...changes,
});
const waitingRun = (...items: unknown[]): WaitingRun => ({
  runId: '7',
  flowId: 'flow',
  waitNode: 'Chờ',
  waitRound: 0,
  items,
});

describe('readHandover', () => {
  it('reads one piece of work', () => {
    expect(readHandover(waitingRun(item()), BASE)).toEqual({
      kind: 'valid',
      stepId: 'buoc',
      input: 'Email của khách',
      resumeUrl: `${BASE}/webhook-waiting/7?signature=abc`,
    });
  });

  it('turns any input into text', () => {
    const inputOf = (input: unknown) => {
      const handover = readHandover(waitingRun(item({ input })), BASE);
      return handover.kind === 'valid' ? handover.input : handover;
    };
    expect(inputOf({ ten: 'An' })).toBe('{\n  "ten": "An"\n}');
    expect(inputOf(undefined)).toBe('');
    expect(inputOf(null)).toBe('');
    expect(inputOf(5)).toBe('5');
  });

  it("leaves the user's own waits alone", () => {
    for (const items of [[], [{ body: {} }], ['chữ'], [{ aiteam: 'chữ' }]]) {
      expect(readHandover(waitingRun(...items), BASE)).toEqual({ kind: 'foreign' });
    }
  });

  it('takes nothing but the step and the input', () => {
    const handover = readHandover(
      waitingRun(
        item({
          aiteam: { version: 1, stepId: 'buoc', provider: 'codex' },
          folder: 'C:/',
          engine: 1,
        }),
      ),
      BASE,
    );
    expect(Object.keys(handover).sort()).toEqual(['input', 'kind', 'resumeUrl', 'stepId']);
  });

  it.each([
    ['two items', [item(), item()], 'STEP_ITEM_COUNT'],
    [
      'a version of the future',
      [item({ aiteam: { version: 2, stepId: 'b' } })],
      'STEP_VERSION_UNKNOWN',
    ],
    ['no step', [item({ aiteam: { version: 1 } })], 'STEP_VERSION_UNKNOWN'],
    ['51 KB of input', [item({ input: 'ă'.repeat(26_112) })], 'STEP_INPUT_TOO_LARGE'],
  ])('answers the flow about %s', (_label, items, code) => {
    expect(readHandover(waitingRun(...items), BASE)).toMatchObject({
      kind: 'invalid',
      code,
      resumeUrl: `${BASE}/webhook-waiting/7?signature=abc`,
    });
  });

  it.each([
    'http://localhost:5679/webhook-waiting/7?signature=abc',
    'https://evil.example/webhook-waiting/7',
    `${BASE}/webhook-waiting/8?signature=abc`,
    `${BASE}/rest/users`,
    `${BASE}/webhook-waiting/../rest/users`,
    'http://a:b@localhost:5678/webhook-waiting/7',
    'không phải địa chỉ',
    undefined,
  ])('never sends anything to %s', (resumeUrl) => {
    const handover = readHandover(waitingRun(item({ resumeUrl })), BASE);
    expect(handover).toMatchObject({
      kind: 'invalid',
      code: 'RESUME_URL_MISMATCH',
      resumeUrl: null,
    });
    expect(JSON.stringify(handover)).toContain('WEBHOOK_URL');
    expect(JSON.stringify(handover)).not.toContain('signature');
  });

  it('accepts a server under a path', () => {
    const resumeUrl = 'https://n8n.example.com/base/webhook-waiting/7/tiep?signature=a';
    expect(
      readHandover(waitingRun(item({ resumeUrl })), 'https://n8n.example.com/base'),
    ).toMatchObject({ kind: 'valid', resumeUrl });
  });
});
