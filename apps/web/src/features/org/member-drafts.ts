import type { MemberDraft } from '@aiteam/contracts';

/** A proposed member being edited; `key` follows it when others are removed. */
export type EditableMember = MemberDraft & { key: number };

/** How far below the first level of the list the member is. */
export function depthOf(members: readonly EditableMember[], index: number): number {
  const superior = members[index]?.reportsToIndex ?? null;
  return superior === null ? 0 : 1 + depthOf(members, superior);
}

/**
 * Takes one member out. Whoever reported to it reports to its superior; when it was the head of an
 * empty department, its first subordinate becomes the head.
 */
export function removeMemberDraft(
  members: readonly EditableMember[],
  removedIndex: number,
): EditableMember[] {
  const removed = members[removedIndex];
  if (removed === undefined) return [...members];
  const isHead = removed.reportsToIndex === null && removed.reportsToPositionId === null;
  const newHeadIndex = isHead
    ? members.findIndex((member) => member.reportsToIndex === removedIndex)
    : -1;
  return members.flatMap((member, index) => {
    if (index === removedIndex) return [];
    let { reportsToIndex, reportsToPositionId } = member;
    if (reportsToIndex === removedIndex) {
      reportsToIndex = isHead && index !== newHeadIndex ? newHeadIndex : removed.reportsToIndex;
      reportsToPositionId = removed.reportsToPositionId;
    }
    if (reportsToIndex !== null && reportsToIndex > removedIndex) reportsToIndex -= 1;
    return [{ ...member, reportsToIndex, reportsToPositionId }];
  });
}
