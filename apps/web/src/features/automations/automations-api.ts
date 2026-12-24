import {
  connectionStartSchema,
  deliveryActionListSchema,
  deliveryActionSchema,
  deliveryListSchema,
  deliverySchema,
  type ResolveDeliveryRequest,
  type SaveDeliveryActionRequest,
  type SaveScheduleRequest,
  scheduleListSchema,
  scheduleSchema,
} from '@aiteam/contracts';
import { fetchApiJson, sendApiCommand, sendApiJson } from '../../shared/api/api-client';
import { invalidateApiQueries } from '../../shared/api/use-api-query';

async function refreshAfterWrite<Result>(pendingWrite: Promise<Result>): Promise<Result> {
  const result = await pendingWrite;
  invalidateApiQueries();
  return result;
}

const scheduleUrl = (scheduleId: string) => `/api/schedules/${encodeURIComponent(scheduleId)}`;

export const loadSchedules = () => fetchApiJson('/api/schedules', scheduleListSchema);

/** null: a new schedule. */
export const saveSchedule = (scheduleId: string | null, request: SaveScheduleRequest) =>
  refreshAfterWrite(
    scheduleId === null
      ? sendApiJson('POST', '/api/schedules', request, scheduleSchema)
      : sendApiJson('PUT', scheduleUrl(scheduleId), request, scheduleSchema),
  );

export const toggleSchedule = (scheduleId: string, enabled: boolean) =>
  refreshAfterWrite(
    sendApiJson('PATCH', `${scheduleUrl(scheduleId)}/enabled`, { enabled }, scheduleSchema),
  );

export const runScheduleNow = (scheduleId: string) =>
  refreshAfterWrite(
    sendApiJson('POST', `${scheduleUrl(scheduleId)}/runs`, undefined, scheduleSchema),
  );

export const deleteSchedule = (scheduleId: string) =>
  refreshAfterWrite(sendApiCommand('DELETE', scheduleUrl(scheduleId)));

/** The agent does its whole part; the items are only shown, never sent. */
export const runScheduleTrial = (scheduleId: string) =>
  refreshAfterWrite(
    sendApiJson('POST', `${scheduleUrl(scheduleId)}/trials`, undefined, scheduleSchema),
  );

const ACTIONS_URL = '/api/delivery-actions';
const actionUrl = (actionId: string) => `${ACTIONS_URL}/${encodeURIComponent(actionId)}`;

export const loadDeliveryActions = () => fetchApiJson(ACTIONS_URL, deliveryActionListSchema);

/** null: a new action. */
export const saveDeliveryAction = (actionId: string | null, request: SaveDeliveryActionRequest) =>
  refreshAfterWrite(
    actionId === null
      ? sendApiJson('POST', ACTIONS_URL, request, deliveryActionSchema)
      : sendApiJson('PUT', actionUrl(actionId), request, deliveryActionSchema),
  );

export const deleteDeliveryAction = (actionId: string) =>
  refreshAfterWrite(sendApiCommand('DELETE', actionUrl(actionId)));

/** Resolves with the page of Google where the user signs in. */
export const startYoutubeConnection = (actionId: string) =>
  sendApiJson('POST', `${actionUrl(actionId)}/connection`, undefined, connectionStartSchema);

export type DeliverySource = { kind: 'run' | 'action'; id: string };

export const loadDeliveries = ({ kind, id }: DeliverySource) =>
  fetchApiJson(
    kind === 'action'
      ? `${actionUrl(id)}/deliveries`
      : `/api/schedule-runs/${encodeURIComponent(id)}/deliveries`,
    deliveryListSchema,
  );

const deliveryUrl = (deliveryId: string) => `/api/deliveries/${encodeURIComponent(deliveryId)}`;

export const buildDeliveryFileUrl = (deliveryId: string, field: string) =>
  `${deliveryUrl(deliveryId)}/files/${encodeURIComponent(field)}`;

export const resolveDelivery = (
  deliveryId: string,
  resolution: ResolveDeliveryRequest['resolution'],
) =>
  refreshAfterWrite(
    sendApiJson('POST', `${deliveryUrl(deliveryId)}/resolution`, { resolution }, deliverySchema),
  );
