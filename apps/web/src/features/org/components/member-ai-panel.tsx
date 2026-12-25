'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  addMemberBatchRequestSchema,
  AGENT_NAME_MAX_LENGTH,
  type AgentDetail,
  ORG_GOAL_MAX_LENGTH,
  type OrgTreeNode,
  proposeMembersRequestSchema,
} from '@aiteam/contracts';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { addMemberBatch, proposeMembers } from '../../organization/organization-api';
import { depthOf, type EditableMember, removeMemberDraft } from '../member-drafts';
import { listTreeMembers } from '../org-tree-navigation';
import {
  DEFAULT_ENGINE_CHOICE,
  type EngineChoice,
  EngineFields,
  toEngineRequest,
} from './engine-fields';
import { RoleField } from './role-field';
import styles from './org-screen.module.css';

/** AI drafts members from what the department does; the user edits them, then creates them all. */
export function MemberAiPanel({
  departmentId,
  departmentName,
  root,
  onCreated,
  onClose,
}: {
  departmentId: string;
  departmentName: string;
  root: OrgTreeNode | null;
  onCreated: (members: AgentDetail[]) => void;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState('');
  const [engine, setEngine] = useState<EngineChoice>(DEFAULT_ENGINE_CHOICE);
  const [members, setMembers] = useState<EditableMember[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const { outcome, isPending, performAction } = useActionOutcome();
  // Closing the panel unmounts it; an answer that comes later is dropped.
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const askForMembers = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = proposeMembersRequestSchema.safeParse({ goal, ...toEngineRequest(engine) });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Kiểm tra lại các ô đã nhập.');
      return;
    }
    setFormError(null);
    const proposal = await performAction(
      () => proposeMembers(departmentId, parsed.data),
      () => null,
    );
    if (proposal !== undefined && isMounted.current) {
      const firstKey = Date.now();
      setMembers(proposal.members.map((member, index) => ({ ...member, key: firstKey + index })));
    }
  };

  const createMembers = async () => {
    const parsed = addMemberBatchRequestSchema.safeParse({
      ...toEngineRequest(engine),
      members: members.map(({ name, role, reportsToIndex, reportsToPositionId }) => ({
        name,
        role,
        reportsToIndex,
        reportsToPositionId,
      })),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const row = issue?.path[0] === 'members' ? Number(issue.path[1]) + 1 : Number.NaN;
      setFormError(`${Number.isNaN(row) ? '' : `Người thứ ${row}: `}${issue?.message ?? ''}`);
      return;
    }
    setFormError(null);
    const created = await performAction(
      () => addMemberBatch(departmentId, parsed.data),
      () => null,
    );
    if (created !== undefined) onCreated(created);
  };

  const changeMember = (index: number, change: Partial<EditableMember>) =>
    setMembers((current) =>
      current.map((member, position) => (position === index ? { ...member, ...change } : member)),
    );
  const nameOfSuperior = (member: EditableMember) =>
    member.reportsToIndex !== null
      ? members[member.reportsToIndex]?.name
      : listTreeMembers(root).find((seat) => seat.positionId === member.reportsToPositionId)?.agent
          .name;

  return (
    <InlinePanel title={`AI gợi ý phân cấp cho ${departmentName}`} emphasised>
      <form className={styles.form} onSubmit={(event) => void askForMembers(event)} noValidate>
        <label className={controlStyles.field}>
          Phòng này làm gì?
          <textarea
            value={goal}
            rows={4}
            maxLength={ORG_GOAL_MAX_LENGTH}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="Đăng bài và video mỗi ngày, gửi mail xin việc"
            className={`${controlStyles.fieldInput} ${styles.goalInput}`}
          />
        </label>
        <EngineFields choice={engine} onChange={setEngine} />
        <span className={styles.fieldHint}>
          AI này viết gợi ý (tốn một lượt) và là bộ não của các thành viên được tạo. Người đang có
          trong phòng giữ nguyên.
        </span>
        {isPending && members.length === 0 && (
          <p role="status" className={styles.mutedText}>
            AI đang gợi ý (tối đa 3 phút)
          </p>
        )}
        <div className={controlStyles.buttonRow}>
          <button
            type="submit"
            className={
              members.length === 0 ? controlStyles.primaryButton : controlStyles.secondaryButton
            }
            disabled={isPending}
          >
            {members.length === 0 ? 'Gợi ý' : 'Gợi ý lại'}
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Đóng
          </button>
        </div>
      </form>
      {members.length > 0 && (
        <div className={styles.form}>
          <ol aria-label="Thành viên được gợi ý" className={styles.draftList}>
            {members.map((member, index) => (
              <li
                key={member.key}
                className={styles.draftMember}
                style={{ marginInlineStart: `${Math.min(depthOf(members, index), 4) * 14}px` }}
              >
                <input
                  type="text"
                  value={member.name}
                  aria-label={`Tên người thứ ${index + 1}`}
                  maxLength={AGENT_NAME_MAX_LENGTH}
                  onChange={(event) => changeMember(index, { name: event.target.value })}
                  className={controlStyles.fieldInput}
                />
                <RoleField
                  role={member.role}
                  root={root}
                  accessibleLabel={`Vai trò của ${member.name}`}
                  onChange={(role) => changeMember(index, { role })}
                />
                <div className={styles.draftFooter}>
                  <span className={styles.fieldHint}>
                    {nameOfSuperior(member) === undefined
                      ? 'Trưởng phòng'
                      : `Báo cáo cho ${nameOfSuperior(member)}`}
                  </span>
                  <button
                    type="button"
                    className={controlStyles.secondaryButton}
                    aria-label={`Bỏ ${member.name}`}
                    onClick={() => setMembers(removeMemberDraft(members, index))}
                    disabled={isPending}
                  >
                    Bỏ
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <span className={styles.fieldHint}>
            Thành viên mới chỉ có quyền đọc. Mở từng agent để cho sửa file hoặc dùng mạng.
          </span>
          <button
            type="button"
            className={controlStyles.primaryButton}
            onClick={() => void createMembers()}
            disabled={isPending}
          >
            Tạo {members.length} thành viên
          </button>
        </div>
      )}
      {formError !== null && (
        <span role="alert" className={controlStyles.fieldError}>
          {formError}
        </span>
      )}
      <StatusNotice outcome={outcome} />
    </InlinePanel>
  );
}
