import {
  createdN8nFlowSchema,
  n8nConnectionCheckSchema,
  n8nConnectionListSchema,
  n8nConnectionSchema,
  type N8nFlowDraft,
  n8nFlowListSchema,
  n8nFlowProposalSchema,
  type ProposeN8nFlowRequest,
  type SaveN8nConnectionRequest,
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

/** Only a draft: nothing is created on n8n. */
export const proposeN8nFlow = (connectionId: string, request: ProposeN8nFlowRequest) =>
  sendApiJson(
    'POST',
    `${connectionUrl(connectionId)}/flow-proposals`,
    request,
    n8nFlowProposalSchema,
  );

export const createN8nFlow = (connectionId: string, draft: N8nFlowDraft) =>
  refreshAfterWrite(
    sendApiJson('POST', `${connectionUrl(connectionId)}/flows`, { draft }, createdN8nFlowSchema),
  );
