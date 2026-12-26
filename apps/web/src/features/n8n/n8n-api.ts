import {
  type DecideN8nStepRequest,
  createdN8nFlowSchema,
  n8nConnectionCheckSchema,
  n8nConnectionListSchema,
  n8nConnectionSchema,
  type N8nFlowDraft,
  n8nFlowListSchema,
  n8nFlowPermissionSchema,
  n8nFlowProposalSchema,
  n8nStepListSchema,
  n8nStepRequestListSchema,
  n8nStepSchema,
  type ProposeN8nFlowRequest,
  type SaveN8nConnectionRequest,
  type SaveN8nStepRequest,
} from '@aiteam/contracts';
import { fetchApiJson, sendApiCommand, sendApiJson } from '../../shared/api/api-client';
import { invalidateApiQueries } from '../../shared/api/use-api-query';

const CONNECTIONS_URL = '/api/n8n/connections';
const connectionUrl = (connectionId: string) =>
  `${CONNECTIONS_URL}/${encodeURIComponent(connectionId)}`;

async function refreshAfterWrite<Result>(pendingWrite: Promise<Result>): Promise<Result> {
  const result = await pendingWrite;
  invalidateApiQueries();
  return result;
}

export const loadN8nConnections = () => fetchApiJson(CONNECTIONS_URL, n8nConnectionListSchema);

/** null: a new connection. */
export const saveN8nConnection = (connectionId: string | null, request: SaveN8nConnectionRequest) =>
  refreshAfterWrite(
    connectionId === null
      ? sendApiJson('POST', CONNECTIONS_URL, request, n8nConnectionSchema)
      : sendApiJson('PUT', connectionUrl(connectionId), request, n8nConnectionSchema),
  );

export const deleteN8nConnection = (connectionId: string) =>
  refreshAfterWrite(sendApiCommand('DELETE', connectionUrl(connectionId)));

export const checkN8nConnection = (connectionId: string) =>
  sendApiJson('POST', `${connectionUrl(connectionId)}/checks`, undefined, n8nConnectionCheckSchema);

export const loadN8nFlows = (connectionId: string) =>
  fetchApiJson(`${connectionUrl(connectionId)}/flows`, n8nFlowListSchema);

export const toggleN8nFlow = (connectionId: string, flowId: string, active: boolean) =>
  refreshAfterWrite(
    sendApiCommand(
      'PATCH',
      `${connectionUrl(connectionId)}/flows/${encodeURIComponent(flowId)}/active`,
      { active },
    ),
  );

/** Only a draft: nothing is created on n8n. Aborting also stops the AI. */
export const proposeN8nFlow = (
  connectionId: string,
  request: ProposeN8nFlowRequest,
  signal: AbortSignal,
) =>
  sendApiJson(
    'POST',
    `${connectionUrl(connectionId)}/flow-proposals`,
    request,
    n8nFlowProposalSchema,
    signal,
  );

export const createN8nFlow = (connectionId: string, draft: N8nFlowDraft) =>
  refreshAfterWrite(
    sendApiJson('POST', `${connectionUrl(connectionId)}/flows`, { draft }, createdN8nFlowSchema),
  );

/** Lets a flow hand work to aiteam, or stops taking new work from it. */
export const allowFlowHandover = (connectionId: string, flowId: string, allowed: boolean) =>
  refreshAfterWrite(
    sendApiJson(
      'PATCH',
      `${connectionUrl(connectionId)}/flows/${encodeURIComponent(flowId)}/handover`,
      { allowed },
      n8nFlowPermissionSchema,
    ),
  );

const STEPS_URL = '/api/n8n/steps';
const stepUrl = (stepId: string) => `${STEPS_URL}/${encodeURIComponent(stepId)}`;

export const loadN8nSteps = () => fetchApiJson(STEPS_URL, n8nStepListSchema);

/** null: a new step. */
export const saveN8nStep = (stepId: string | null, request: SaveN8nStepRequest) =>
  refreshAfterWrite(
    stepId === null
      ? sendApiJson('POST', STEPS_URL, request, n8nStepSchema)
      : sendApiJson('PUT', stepUrl(stepId), request, n8nStepSchema),
  );

export const deleteN8nStep = (stepId: string) =>
  refreshAfterWrite(sendApiCommand('DELETE', stepUrl(stepId)));

/** The latest work of one flow, or without it all unfinished work of the server. */
export const loadN8nStepRequests = (connectionId: string, flowId?: string) =>
  fetchApiJson(
    `/api/n8n/step-requests?${new URLSearchParams({ connectionId, ...(flowId === undefined ? {} : { flowId }) }).toString()}`,
    n8nStepRequestListSchema,
  );

export const decideN8nStepRequest = (requestId: string, decision: DecideN8nStepRequest) =>
  refreshAfterWrite(
    sendApiCommand(
      'POST',
      `/api/n8n/step-requests/${encodeURIComponent(requestId)}/decision`,
      decision,
    ),
  );
