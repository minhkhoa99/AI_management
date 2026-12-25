import {
  type AgentProvider,
  type AgentRole,
  isBuiltInRole,
  isSameRole,
  type TeamMode,
} from '@aiteam/contracts';

/** The roles the user typed, each once whatever its case ('user' and 'department' left out). */
export function listCustomRoles(roles: readonly AgentRole[]): AgentRole[] {
  const customRoles = roles.filter(
    (role) => !isBuiltInRole(role) && role !== 'user' && role !== 'department',
  );
  return customRoles.filter(
    (role, index) => customRoles.findIndex((other) => isSameRole(other, role)) === index,
  );
}

export interface ProviderPresentation {
  label: string;
  note: string;
  background: string;
  foreground: string;
}

/** Short names of the local engines, for narrow spaces. */
export const LOCAL_ENGINE_MARKS = { claude_code: 'CC', codex: 'CX', antigravity: 'AG' } as const;

/** Colours follow the design mockup (Claude Code blue, Codex green, Custom API amber). */
export const PROVIDER_PRESENTATION: Record<AgentProvider, ProviderPresentation> = {
  claude_code: {
    label: 'Claude Code',
    note: 'Tài khoản Claude đã đăng nhập',
    background: '#1C3256',
    foreground: '#B9D3FF',
  },
  codex: {
    label: 'Codex',
    note: 'Tài khoản ChatGPT đã đăng nhập',
    background: '#113329',
    foreground: '#86E8C4',
  },
  antigravity: {
    label: 'Antigravity',
    note: 'Tài khoản Antigravity đã đăng nhập',
    background: '#2A1F4D',
    foreground: '#CDBBFF',
  },
  custom_api: {
    label: 'Custom API',
    note: 'OpenAI-compatible hoặc Anthropic',
    background: '#3A2A12',
    foreground: '#F7CD90',
  },
};

export const TEAM_MODE_PRESENTATION: Record<TeamMode, { label: string; hint: string }> = {
  orchestrator: {
    label: 'Orchestrator riêng',
    hint: 'Nền tảng tự điều phối từng agent, mỗi agent dùng bộ não riêng.',
  },
  claude_code_teams: {
    label: 'Claude Code agent teams',
    hint: 'Cả phòng giao cho một phiên Claude Code bật agent teams; nền tảng đọc log và hook.',
  },
  codex_subagents: {
    label: 'Codex subagents',
    hint: 'Cả phòng giao cho Codex lead điều phối subagent; nền tảng đọc log và hook.',
  },
};

/** Palette offered when creating or recolouring a department (first three from the design). */
export const DEPARTMENT_COLOR_CHOICES = [
  '#60A5FA',
  '#F472B6',
  '#2DD4BF',
  '#A78BFA',
  '#FBBF24',
  '#F97316',
  '#34D399',
  '#F87171',
] as const;

export function buildInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0]?.[0] ?? ''}${words[words.length - 1]?.[0] ?? ''}`
      : (words[0] ?? '').slice(0, 2);
  return initials.toLocaleUpperCase('vi');
}

export function buildOrgHref(departmentId: string, agentId?: string): string {
  const searchParams = new URLSearchParams({ dept: departmentId });
  if (agentId !== undefined) {
    searchParams.set('agent', agentId);
  }
  return `/org/?${searchParams.toString()}`;
}
