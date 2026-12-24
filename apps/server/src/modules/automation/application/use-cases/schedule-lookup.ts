import { NotFoundError } from '../../../../shared/errors/app-error';
import type { Schedule } from '../../domain/entities/schedule';
import type { ScheduleRepository } from '../../domain/repositories/schedule.repository';

export function requireSchedule(repository: ScheduleRepository, scheduleId: string): Schedule {
  const schedule = repository.findSchedule(scheduleId);
  if (schedule === undefined) {
    throw new NotFoundError('Không tìm thấy lịch.', { code: 'SCHEDULE_NOT_FOUND' });
  }
  return schedule;
}
