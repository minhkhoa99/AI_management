import { describe, expect, it } from 'vitest';
import {
  n8nBaseUrlSchema,
  n8nFlowDraftSchema,
  proposeN8nFlowRequestSchema,
  saveN8nConnectionRequestSchema,
} from './n8n';
import { n8nFlowIdSchema } from './n8n-step-requests';

const node = (name: string, parameters: Record<string, unknown> = {}) => ({
  name,
  type: 'n8n-nodes-base.set',
  typeVersion: 3.4,
  parameters,
});

describe('n8n contracts', () => {
  it.each(['http://localhost:5678', 'https://ten.app.n8n.cloud', 'https://n8n.example.com/base'])(
    'accepts %s',
    (url) => {
      expect(n8nBaseUrlSchema.safeParse(url).success).toBe(true);
    },
  );

  it.each([
    // The browser would send aiteam's session cookie to n8n: cookies ignore the port.
    'http://127.0.0.1:5678',
    'https://127.0.0.1:5678',
    'http://127.1:5678',
    'http://[::1]:5678',
    'http://n8n.example.com',
    'https://u:p@x.com',
    'https://x.com?a=1',
    'not a url',
  ])('refuses %s', (url) => {
    expect(n8nBaseUrlSchema.safeParse(url).success).toBe(false);
  });

  it('says what to type instead of 127.0.0.1', () => {
    const parsed = n8nBaseUrlSchema.safeParse('http://127.0.0.1:5678');
    expect(parsed.error?.issues.map(({ message }) => message).join()).toContain('localhost');
  });

  it('refuses an API key that cannot be a header', () => {
    const request = { name: 'n8n', baseUrl: 'http://localhost:5678' };
    const accepts = (apiKey: string) =>
      saveN8nConnectionRequestSchema.safeParse({ ...request, apiKey }).success;
    expect(accepts('eyJhbGciOi.abc-_=')).toBe(true);
    expect(accepts('khoá')).toBe(false);
    expect(accepts('a\nb')).toBe(false);
  });

  it('refuses ids that could change the path', () => {
    expect(n8nFlowIdSchema.safeParse('aZ09_-').success).toBe(true);
    expect(n8nFlowIdSchema.safeParse('../x').success).toBe(false);
  });

  it('limits the size of a draft', () => {
    const draft = (nodes: unknown[]) => ({ name: 'Luồng', nodes, links: [] });
    const nodes = (count: number) => Array.from({ length: count }, (_, i) => node(`b${i}`));
    expect(n8nFlowDraftSchema.safeParse(draft(nodes(30))).success).toBe(true);
    expect(n8nFlowDraftSchema.safeParse(draft(nodes(31))).success).toBe(false);
    expect(
      n8nFlowDraftSchema.safeParse(draft([node('b', { text: 'x'.repeat(100_001) })])).success,
    ).toBe(false);
  });

  it('asks for the work to automate', () => {
    expect(
      proposeN8nFlowRequestSchema.safeParse({ goal: '  ', provider: 'claude_code' }).success,
    ).toBe(false);
  });
});
