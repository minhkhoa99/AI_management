import { n8nStepRequestListSchema } from '@aiteam/contracts';
import { fetchApiJson } from '../../shared/api/api-client';

// On every screen, so apart from n8n-api.ts: nothing else of n8n is loaded with the bell.

export const loadWaitingN8nRequests = () =>
  fetchApiJson('/api/n8n/step-requests?status=waiting_approval', n8nStepRequestListSchema);

/** Empty: the task was not made for a flow. */
export const loadN8nRequestsOfTask = (taskId: string) =>
  fetchApiJson(
    `/api/n8n/step-requests?taskId=${encodeURIComponent(taskId)}`,
    n8nStepRequestListSchema,
  );
