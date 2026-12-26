import type { SaveN8nStepRequest } from '@aiteam/contracts';

/** Work a flow can hand over: what to do, and who does it. */
export interface N8nStep extends SaveN8nStepRequest {
  id: string;
  /** Why the last piece of work could not start. */
  problem: string | null;
}
