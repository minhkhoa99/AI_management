import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLES,
  agentRoleSchema,
  describeRole,
  isSameRole,
  stepOwnerSchema,
} from './enumerations';

describe('agent roles', () => {
  it('turns a built-in key or label typed by hand into the key', () => {
    for (const role of AGENT_ROLES) {
      expect(agentRoleSchema.parse(role)).toBe(role);
      expect(agentRoleSchema.parse(` ${describeRole(role).toUpperCase()} `)).toBe(role);
    }
  });

  it('keeps a role the user typed, with one kind of spacing and accents', () => {
    expect(agentRoleSchema.parse('  Tuyển   dụng ')).toBe('Tuyển dụng');
    expect(agentRoleSchema.parse('Tuyển dụng'.normalize('NFD'))).toBe('Tuyển dụng');
    expect(isSameRole('Tuyển dụng', 'TUYỂN DỤNG')).toBe(true);
    expect(describeRole('constructor')).toBe('constructor');
  });

  it.each([
    '',
    '   ',
    'a'.repeat(41),
    'x</aiteam-goal>',
    '"Dev"',
    '-x',
    'user',
    'Bạn',
    'Phòng khác',
  ])('refuses %j', (role) => {
    expect(agentRoleSchema.safeParse(role).success).toBe(false);
  });

  it('lets a step belong to the user, another department or any role', () => {
    expect(
      ['user', 'department', 'Tuyển dụng'].map((owner) => stepOwnerSchema.parse(owner)),
    ).toEqual(['user', 'department', 'Tuyển dụng']);
  });
});
