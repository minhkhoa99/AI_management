'use client';

import { type FormEvent, useState } from 'react';
import {
  addDepartmentMemberRequestSchema,
  type AgentDetail,
  type AgentRole,
  describeRole,
  type OrgTreeNode,
} from '@aiteam/contracts';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { addDepartmentMember } from '../../organization/organization-api';
import { collectFieldErrors, listTreeMembers } from '../org-tree-navigation';
import {
  DEFAULT_ENGINE_CHOICE,
  type EngineChoice,
  EngineFields,
  toEngineRequest,
} from './engine-fields';
import { RoleField } from './role-field';
import styles from './org-screen.module.css';

interface AddMemberPanelProps {
  departmentId: string;
  departmentName: string;
  root: OrgTreeNode | null;
  presetManagerPositionId: string | null;
  onAdded: (agent: AgentDetail) => void;
  onCancel: () => void;
}

export function AddMemberPanel(props: AddMemberPanelProps) {
  const members = listTreeMembers(props.root);
  const isFirstMember = members.length === 0;
  const [name, setName] = useState('');
  const [role, setRole] = useState<AgentRole>(isFirstMember ? 'manager' : 'dev');
  const [engine, setEngine] = useState<EngineChoice>(DEFAULT_ENGINE_CHOICE);
  const [managerPositionId, setManagerPositionId] = useState<string>(
    props.presetManagerPositionId ?? members[0]?.positionId ?? '',
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const { outcome, isPending, performAction } = useActionOutcome();

  const submitMember = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = addDepartmentMemberRequestSchema.safeParse({
      name,
      role,
      ...toEngineRequest(engine),
      reportsToPositionId: isFirstMember ? null : managerPositionId,
    });
    if (!parsed.success) {
      setFieldErrors(collectFieldErrors(parsed.error));
      return;
    }
    setFieldErrors({});
    const added = await performAction(
      () => addDepartmentMember(props.departmentId, parsed.data),
      () => null,
    );
    if (added !== undefined) {
      props.onAdded(added);
    }
  };

  return (
    <InlinePanel title={`Thêm thành viên vào ${props.departmentName}`} emphasised>
      <form className={styles.form} onSubmit={(event) => void submitMember(event)} noValidate>
        <label className={controlStyles.field}>
          Tên hiển thị
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Dev mobile"
            maxLength={80}
            className={
              fieldErrors.name === undefined
                ? controlStyles.fieldInput
                : `${controlStyles.fieldInput} ${controlStyles.fieldInputInvalid}`
            }
            aria-invalid={fieldErrors.name !== undefined}
            aria-describedby={fieldErrors.name === undefined ? undefined : 'member-name-error'}
          />
        </label>
        {fieldErrors.name !== undefined && (
          <span id="member-name-error" role="alert" className={controlStyles.fieldError}>
            {fieldErrors.name}
          </span>
        )}
        <RoleField role={role} root={props.root} error={fieldErrors.role} onChange={setRole} />
        <EngineFields choice={engine} onChange={setEngine} />
        <label className={controlStyles.field}>
          Báo cáo cho
          {isFirstMember ? (
            <span className={styles.fieldHint}>
              Thành viên đầu tiên là trưởng phòng, không báo cáo cho ai.
            </span>
          ) : (
            <select
              value={managerPositionId}
              onChange={(event) => setManagerPositionId(event.target.value)}
              className={controlStyles.fieldInput}
            >
              {members.map((member) => (
                <option key={member.positionId} value={member.positionId}>
                  {member.agent.name} ({describeRole(member.agent.role)})
                </option>
              ))}
            </select>
          )}
        </label>
        <StatusNotice outcome={outcome} />
        <div className={controlStyles.buttonRow}>
          <button type="submit" className={controlStyles.primaryButton} disabled={isPending}>
            Thêm vào phòng
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={props.onCancel}>
            Huỷ
          </button>
        </div>
      </form>
    </InlinePanel>
  );
}
