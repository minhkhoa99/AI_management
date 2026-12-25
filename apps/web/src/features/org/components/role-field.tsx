import { useState } from 'react';
import {
  AGENT_ROLE_MAX_LENGTH,
  AGENT_ROLES,
  type AgentRole,
  describeRole,
  type OrgTreeNode,
} from '@aiteam/contracts';
import { controlStyles } from '../../../shared/ui/controls';
import { listCustomRoles } from '../../organization/organization-labels';
import { listTreeMembers } from '../org-tree-navigation';

const TYPE_A_ROLE = '__typed__';

/** A built-in role, one already typed in this department, or a new one ("Tự nhập…"). */
export function RoleField({
  role,
  root,
  error,
  accessibleLabel,
  onChange,
}: {
  role: AgentRole;
  root: OrgTreeNode | null;
  error?: string | undefined;
  /** Replaces the visible label, for a row of a list. */
  accessibleLabel?: string;
  onChange: (role: AgentRole) => void;
}) {
  const [isTyping, setIsTyping] = useState(false);
  const knownRoles = listCustomRoles([
    ...(isTyping ? [] : [role]),
    ...listTreeMembers(root).map((member) => member.agent.role),
  ]);
  return (
    <>
      <label className={controlStyles.field}>
        {accessibleLabel === undefined && 'Vai trò'}
        <select
          value={isTyping ? TYPE_A_ROLE : role}
          aria-label={accessibleLabel}
          onChange={(event) => {
            const typed = event.target.value === TYPE_A_ROLE;
            setIsTyping(typed);
            onChange(typed ? '' : event.target.value);
          }}
          className={controlStyles.fieldInput}
        >
          {[...AGENT_ROLES, ...knownRoles].map((roleOption) => (
            <option key={roleOption} value={roleOption}>
              {describeRole(roleOption)}
            </option>
          ))}
          <option value={TYPE_A_ROLE}>Tự nhập…</option>
        </select>
      </label>
      {isTyping && (
        <input
          type="text"
          value={role}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Tuyển dụng"
          maxLength={AGENT_ROLE_MAX_LENGTH}
          aria-label="Tên vai tự nhập"
          aria-invalid={error !== undefined}
          autoFocus
          className={controlStyles.fieldInput}
        />
      )}
      {error !== undefined && (
        <span role="alert" className={controlStyles.fieldError}>
          {error}
        </span>
      )}
    </>
  );
}
