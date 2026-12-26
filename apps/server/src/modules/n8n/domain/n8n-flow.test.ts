import { describe, expect, it } from 'vitest';
import { listStepNames } from './n8n-flow';

const link = (...names: string[]) => ({ main: [names.map((node) => ({ node }))] });

describe('listStepNames', () => {
  it('follows the links from the trigger, through loops', () => {
    expect(
      listStepNames(
        [
          { name: 'Gửi', type: 'n8n-nodes-base.telegram' },
          { name: 'Lặp', type: 'n8n-nodes-base.splitInBatches' },
          { name: 'Giờ', type: 'n8n-nodes-base.scheduleTrigger' },
          { name: 'Rời', type: 'n8n-nodes-base.set' },
        ],
        { Giờ: link('Lặp'), Lặp: { main: [null, [{ node: 'Gửi' }]] }, Gửi: link('Lặp') },
      ),
    ).toEqual(['Giờ', 'Lặp', 'Gửi']);
  });

  it('starts at a webhook and leaves out disabled steps', () => {
    expect(
      listStepNames(
        [
          { name: 'Gọi vào', type: 'n8n-nodes-base.webhook' },
          { name: 'Tắt', type: 'n8n-nodes-base.set', disabled: true },
          { name: 'Cuối', type: 'n8n-nodes-base.set' },
        ],
        { 'Gọi vào': link('Tắt'), Tắt: link('Cuối') },
      ),
    ).toEqual(['Gọi vào', 'Cuối']);
  });

  it('is empty without a trigger, and lists every step of a long flow', () => {
    expect(listStepNames([{ name: 'A', type: 'n8n-nodes-base.set' }], {})).toEqual([]);
    const nodes = Array.from({ length: 20 }, (_, i) => ({
      name: `b${i}`,
      type: i === 0 ? 'n8n-nodes-base.manualTrigger' : 'n8n-nodes-base.set',
    }));
    const links = Object.fromEntries(nodes.map((_, i) => [`b${i}`, link(`b${i + 1}`)]));
    expect(listStepNames(nodes, links)).toHaveLength(20);
  });
});
