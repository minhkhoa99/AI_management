import { Inject, Injectable } from '@nestjs/common';
import { ConflictError } from '../../../../shared/errors/app-error';
import {
  DELIVERY_REPOSITORY,
  type DeliveryRepository,
} from '../../domain/repositories/delivery.repository';
import type { SaveScheduleRequest, Schedule as ScheduleDto } from '@aiteam/contracts';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import { Schedule } from '../../domain/entities/schedule';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';
import { ScheduleConfigurationPolicy } from './schedule-configuration-policy';
import { requireSchedule } from './schedule-lookup';
import { SchedulePresenter } from './schedule-presenter';

@Injectable()
export class ListSchedulesUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    private readonly presenter: SchedulePresenter,
  ) {}

  listSchedules(): ScheduleDto[] {
    return this.scheduleRepository
      .listSchedules()
      .map((schedule) => this.presenter.presentSchedule(schedule));
  }
}

@Injectable()
export class CreateScheduleUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    private readonly configurationPolicy: ScheduleConfigurationPolicy,
    private readonly presenter: SchedulePresenter,
  ) {}

  async createSchedule(request: SaveScheduleRequest): Promise<ScheduleDto> {
    const configuration = await this.configurationPolicy.requireUsableConfiguration(request);
    const schedule = Schedule.createNew(this.idGenerator.generateId(), configuration, new Date());
    this.scheduleRepository.insertSchedule(schedule);
    return this.presenter.presentSchedule(schedule);
  }
}

@Injectable()
export class UpdateScheduleUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    private readonly configurationPolicy: ScheduleConfigurationPolicy,
    private readonly presenter: SchedulePresenter,
  ) {}

  async updateSchedule(scheduleId: string, request: SaveScheduleRequest): Promise<ScheduleDto> {
    requireSchedule(this.scheduleRepository, scheduleId);
    const configuration = await this.configurationPolicy.requireUsableConfiguration(request);
    // Read after the wait: a run may have moved the next due time meanwhile.
    const schedule = requireSchedule(this.scheduleRepository, scheduleId);
    schedule.changeConfiguration(configuration, new Date());
    this.scheduleRepository.updateSchedule(schedule);
    return this.presenter.presentSchedule(schedule);
  }
}

@Injectable()
export class ToggleScheduleUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    private readonly presenter: SchedulePresenter,
  ) {}

  toggleSchedule(scheduleId: string, enabled: boolean): ScheduleDto {
    const schedule = requireSchedule(this.scheduleRepository, scheduleId);
    if (enabled) schedule.turnOn(new Date());
    else schedule.turnOff();
    this.scheduleRepository.updateSchedule(schedule);
    return this.presenter.presentSchedule(schedule);
  }
}

@Injectable()
export class DeleteScheduleUseCase {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
  ) {}

  deleteSchedule(scheduleId: string): void {
    requireSchedule(this.scheduleRepository, scheduleId);
    // The run goes with the schedule, so what its task made would silently never be sent.
    if (this.deliveryRepository.hasOpenRun({ scheduleId })) {
      throw new ConflictError(
        'Lịch còn một lần chạy chưa gửi xong. Tắt lịch, rồi duyệt hoặc xoá task đó trước khi xoá lịch.',
        { code: 'SCHEDULE_RUN_NOT_SENT' },
      );
    }
    this.scheduleRepository.deleteSchedule(scheduleId);
  }
}
