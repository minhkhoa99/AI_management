import type { N8nRunStatus } from '@aiteam/contracts';
import type { WaitingRun } from '../../domain/handover';
import type { N8nFlowDefinition } from '../../domain/n8n-flow';

export const N8N_GATEWAY = Symbol('N8N_GATEWAY');

export interface N8nCredentials {
  baseUrl: string;
  apiKey: string;
}

export interface N8nFlowSummary {
  id: string;
  name: string;
  active: boolean;
  stepNames: string[];
}

export interface N8nLatestRun {
  flowId: string;
  status: N8nRunStatus;
  startedAt: string | null;
}

export interface StoppedRun {
  runId: string;
  /** Changes with every new wait of the run. */
  stoppedAt: string | null;
}

/** Calls the user's n8n server. Every failure is an AppError that says what to do about it. */
export interface N8nGateway {
  /** Archived flows are left out; `truncated` when the server has more than were read. */
  listFlows(credentials: N8nCredentials): Promise<{ flows: N8nFlowSummary[]; truncated: boolean }>;
  /** The newest run of each flow, among the newest runs of the server. */
  listLatestRuns(credentials: N8nCredentials): Promise<N8nLatestRun[]>;
  /** The flow is created turned off. Never repeated: N8N_CREATE_UNCERTAIN when unsure it worked. */
  createFlow(credentials: N8nCredentials, flow: N8nFlowDefinition): Promise<{ id: string }>;
  setFlowActive(credentials: N8nCredentials, flowId: string, active: boolean): Promise<void>;
  /** Newest first, 100 at most, without their content. */
  listWaitingRuns(credentials: N8nCredentials, flowId: string): Promise<StoppedRun[]>;
  /** null: the run is gone or no longer waits. */
  readWaitingRun(credentials: N8nCredentials, runId: string): Promise<WaitingRun | null>;
  /** The address is a secret and needs no API key. `unclear`: only reading the run again tells. */
  resumeRun(resumeUrl: string, body: unknown): Promise<'accepted' | 'unclear'>;
}
