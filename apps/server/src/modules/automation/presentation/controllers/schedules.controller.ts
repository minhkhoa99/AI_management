import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  entityIdSchema,
  type SaveScheduleRequest,
  saveScheduleRequestSchema,
  type Schedule,
  type ToggleScheduleRequest,
  toggleScheduleRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import {
  CreateScheduleUseCase,
  DeleteScheduleUseCase,
  ListSchedulesUseCase,
  ToggleScheduleUseCase,
  UpdateScheduleUseCase,
} from '../../application/use-cases/manage-schedule.use-cases';
import { RunScheduleNowUseCase } from '../../application/use-cases/run-schedule-now.use-case';

const scheduleIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã lịch');

@Controller('api/schedules')
export class SchedulesController {
  constructor(
    private readonly listSchedulesUseCase: ListSchedulesUseCase,
    private readonly createScheduleUseCase: CreateScheduleUseCase,
    private readonly updateScheduleUseCase: UpdateScheduleUseCase,
    private readonly toggleScheduleUseCase: ToggleScheduleUseCase,
    private readonly deleteScheduleUseCase: DeleteScheduleUseCase,
    private readonly runScheduleNowUseCase: RunScheduleNowUseCase,
  ) {}

  @Get()
  listSchedules(): Schedule[] {
    return this.listSchedulesUseCase.listSchedules();
  }

  @Post()
  createSchedule(
    @Body(new ZodRequestPipe(saveScheduleRequestSchema)) request: SaveScheduleRequest,
  ): Promise<Schedule> {
    return this.createScheduleUseCase.createSchedule(request);
  }

  @Put(':scheduleId')
  updateSchedule(
    @Param('scheduleId', scheduleIdPipe) scheduleId: string,
    @Body(new ZodRequestPipe(saveScheduleRequestSchema)) request: SaveScheduleRequest,
  ): Promise<Schedule> {
    return this.updateScheduleUseCase.updateSchedule(scheduleId, request);
  }

  @Patch(':scheduleId/enabled')
  toggleSchedule(
    @Param('scheduleId', scheduleIdPipe) scheduleId: string,
    @Body(new ZodRequestPipe(toggleScheduleRequestSchema)) request: ToggleScheduleRequest,
  ): Schedule {
    return this.toggleScheduleUseCase.toggleSchedule(scheduleId, request.enabled);
  }

  @Delete(':scheduleId')
  @HttpCode(204)
  deleteSchedule(@Param('scheduleId', scheduleIdPipe) scheduleId: string): void {
    this.deleteScheduleUseCase.deleteSchedule(scheduleId);
  }

  @Post(':scheduleId/trials')
  runScheduleTrial(@Param('scheduleId', scheduleIdPipe) scheduleId: string): Promise<Schedule> {
    return this.runScheduleNowUseCase.runScheduleTrial(scheduleId);
  }

  @Post(':scheduleId/runs')
  runScheduleNow(@Param('scheduleId', scheduleIdPipe) scheduleId: string): Promise<Schedule> {
    return this.runScheduleNowUseCase.runScheduleNow(scheduleId);
  }
}
