import { describe, expect, it } from 'vitest';
import { depthOf, type EditableMember, removeMemberDraft } from './member-drafts';

const member = (
  name: string,
  reportsToIndex: number | null,
  reportsToPositionId: string | null = null,
): EditableMember => ({ key: 0, name, role: 'dev', reportsToIndex, reportsToPositionId });

const outline = (members: EditableMember[]) =>
  members.map(({ name, reportsToIndex, reportsToPositionId }) => [
    name,
    reportsToPositionId ?? (reportsToIndex === null ? null : members[reportsToIndex]?.name),
  ]);

describe('removeMemberDraft', () => {
  const tree = [member('A', null), member('B', 0), member('C', 1), member('D', 1), member('E', 0)];

  it('moves the subordinates of the removed member up one level', () => {
    expect(depthOf(tree, 2)).toBe(2);
    expect(outline(removeMemberDraft(tree, 1))).toEqual([
      ['A', null],
      ['C', 'A'],
      ['D', 'A'],
      ['E', 'A'],
    ]);
  });

  it('makes the first subordinate the head when the head is removed', () => {
    expect(outline(removeMemberDraft(tree, 0))).toEqual([
      ['B', null],
      ['C', 'B'],
      ['D', 'B'],
      ['E', 'B'],
    ]);
  });

  it('keeps the link to someone already in the department', () => {
    const attached = [member('A', null, 'seat-1'), member('B', 0), member('C', null, 'seat-2')];
    expect(outline(removeMemberDraft(attached, 0))).toEqual([
      ['B', 'seat-1'],
      ['C', 'seat-2'],
    ]);
  });
});
