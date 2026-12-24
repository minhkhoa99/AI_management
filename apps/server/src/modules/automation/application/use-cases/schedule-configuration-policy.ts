import { Inject, Injectable } from '@nestjs/common';
import type { SaveScheduleRequest } from '@aiteam/contracts';
import { ValidationError } from '../../../../shared/errors/app-error';
import { requireDepartment } from '../../../departments/application/use-cases/department-lookup';
import {
  DEPARTMENT_REPOSITORY,
  type DepartmentRepository,
} from '../../../departments/domain/repositories/department.repository';
import { TaskPlacementPolicy } from '../../../orchestration/application/use-cases/task-placement-policy';
import { WorkingDirectoryPolicy } from '../../../orchestration/application/use-cases/working-directory-policy';
import { canMakeResult } from '../../../orchestration/domain/output-step';
import {
  WORKFLOW_REPOSITORY,
  type WorkflowRepository,
} from '../../../orchestration/domain/repositories/workflow.repository';
import type { ScheduleConfiguration } from '../../domain/entities/schedule';

/**
 * Finds mistakes while the user is still at the form instead of at the first run. Every run
 * checks again when it creates the task (the workflow or agent may be gone by then).
 */
@Injectable()
export class ScheduleConfigurationPolicy {
  constructor(
    @Inject(DEPARTMENT_REPOSITORY) private readonly departmentRepository: DepartmentRepository,
    @Inject(WORKFLOW_REPOSITORY) private readonly workflowRepository: WorkflowRepository,
    private readonly placementPolicy: TaskPlacementPolicy,
    private readonly workingDirectoryPolicy: WorkingDirectoryPolicy,
  ) {}

  async requireUsableConfiguration(request: SaveScheduleRequest): Promise<ScheduleConfiguration> {
    const { task, outputStepId } = request;
    requireDepartment(this.departmentRepository, task.departmentId);
    this.placementPolicy.resolveAssignee(task.departmentId, task.assigneeAgentId);
    const workflowId = this.placementPolicy.resolveWorkflow(task.departmentId, task.workflowId);
    await this.workingDirectoryPolicy.requireUsableWorkingDirectory(task.workingDirectory);
    if (outputStepId !== null) this.assertStepMakesResult(workflowId, outputStepId);
    return {
      timing: request.timing,
      reviewPolicy: request.reviewPolicy,
      outputStepId,
      template: task,
    };
  }

  private assertStepMakesResult(workflowId: string | null, stepId: string): void {
    const step =
      workflowId === null
        ? undefined
        : this.workflowRepository
            .findWorkflowById(workflowId)
            ?.toState()
            .steps.find((candidate) => candidate.id === stepId);
    if (step === undefined || !canMakeResult(step)) {
      throw new ValidationError(
        'Bước làm ra kết quả phải là một bước do agent làm (không phải QC) trong quy trình đã chọn.',
        { code: 'SCHEDULE_OUTPUT_STEP_INVALID' },
      );
    }
  }
}
