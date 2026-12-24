import { type SaveScheduleRequest, scheduleListSchema, scheduleSchema } from '@aiteam/contracts';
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
