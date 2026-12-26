import { Inject, Injectable } from '@nestjs/common';
import { ConflictError } from '../../../../shared/errors/app-error';
import {
  DEPARTMENT_REPOSITORY,
  type DepartmentRepository,
} from '../../domain/repositories/department.repository';
import {
  POSITION_REPOSITORY,
  type PositionRepository,
} from '../../domain/repositories/position.repository';
import {
  DEPARTMENT_WORKLOAD,
  type DepartmentWorkload,
} from '../../domain/repositories/department-workload.repository';
import { requireDepartment } from './department-lookup';

@Injectable()
export class DeleteDepartmentUseCase {
  constructor(
    @Inject(DEPARTMENT_REPOSITORY) private readonly departmentRepository: DepartmentRepository,
    @Inject(POSITION_REPOSITORY) private readonly positionRepository: PositionRepository,
    @Inject(DEPARTMENT_WORKLOAD) private readonly workload: DepartmentWorkload,
  ) {}

  /** Only an empty department can be deleted: no members, no tasks (finished ones included). */
  deleteDepartment(departmentId: string): void {
    const department = requireDepartment(this.departmentRepository, departmentId);
    const memberCount = this.positionRepository.listPositionsByDepartment(departmentId).length;
    if (memberCount > 0) {
      throw new ConflictError(
        `Phòng "${department.name}" còn ${memberCount} thành viên. Xoá các thành viên trước.`,
        { code: 'DEPARTMENT_NOT_EMPTY' },
      );
    }
    const taskCount = this.workload.countTasksOfDepartment(departmentId);
    if (taskCount > 0) {
      throw new ConflictError(
        `Phòng "${department.name}" còn ${taskCount} task. Xoá các task trước.`,
        { code: 'DEPARTMENT_HAS_TASKS' },
      );
    }
    const handoffStepCount = this.workload.countHandoffStepsTargeting(departmentId);
    if (handoffStepCount > 0) {
      throw new ConflictError(
        `Phòng "${department.name}" đang nhận bàn giao từ ${handoffStepCount} bước quy trình. Sửa các bước đó trước.`,
        { code: 'DEPARTMENT_RECEIVES_HANDOFFS' },
      );
    }
    const scheduleCount = this.workload.countSchedulesOfDepartment(departmentId);
    if (scheduleCount > 0) {
      throw new ConflictError(
        `Phòng "${department.name}" còn ${scheduleCount} lịch tự động. Xoá các lịch trước.`,
        { code: 'DEPARTMENT_HAS_SCHEDULES' },
      );
    }
    const n8nStepCount = this.workload.countN8nStepsOfDepartment(departmentId);
    if (n8nStepCount > 0) {
      throw new ConflictError(
        `Phòng "${department.name}" đang làm ${n8nStepCount} bước việc của luồng n8n. Sửa hoặc xoá các bước đó trước.`,
        { code: 'DEPARTMENT_HAS_N8N_STEPS' },
      );
    }
    this.departmentRepository.deleteDepartment(departmentId);
  }
}
