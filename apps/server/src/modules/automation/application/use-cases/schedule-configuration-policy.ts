import { Inject, Injectable } from '@nestjs/common';
import { isSameRole, type SaveScheduleRequest } from '@aiteam/contracts';
import { ValidationError } from '../../../../shared/errors/app-error';
import { requireDepartment } from '../../../departments/application/use-cases/department-lookup';
import {
  DEPARTMENT_REPOSITORY,
  type DepartmentRepository,
} from '../../../departments/domain/repositories/department.repository';
import { TaskPlacementPolicy } from '../../../orchestration/application/use-cases/task-placement-policy';
import { WorkingDirectoryPolicy } from '../../../orchestration/application/use-cases/working-directory-policy';
import {
  STAFF_DIRECTORY,
  type StaffDirectory,
} from '../../../orchestration/application/ports/task-execution.ports';
import { canMakeResult, chooseOutputStep } from '../../../orchestration/domain/output-step';
import {
  WORKFLOW_REPOSITORY,
  type WorkflowRepository,
} from '../../../orchestration/domain/repositories/workflow.repository';
import type { ScheduleConfiguration } from '../../domain/entities/schedule';
import {
  DELIVERY_ACTION_REPOSITORY,
  type DeliveryActionRepository,
} from '../../domain/repositories/delivery.repository';
import { requireUsableAction } from './delivery-lookup';

/**
 * Finds mistakes while the user is still at the form instead of at the first run. Every run
 * checks again when it creates the task (the workflow or agent may be gone by then).
 */
@Injectable()
export class ScheduleConfigurationPolicy {
  constructor(
    @Inject(DEPARTMENT_REPOSITORY) private readonly departmentRepository: DepartmentRepository,
    @Inject(WORKFLOW_REPOSITORY) private readonly workflowRepository: WorkflowRepository,
    @Inject(STAFF_DIRECTORY) private readonly staffDirectory: StaffDirectory,
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    private readonly placementPolicy: TaskPlacementPolicy,
    private readonly workingDirectoryPolicy: WorkingDirectoryPolicy,
  ) {}

  async requireUsableConfiguration(request: SaveScheduleRequest): Promise<ScheduleConfiguration> {
    const { task, outputStepId } = request;
    requireDepartment(this.departmentRepository, task.departmentId);
    const assigneeAgentId = this.placementPolicy.resolveAssignee(
      task.departmentId,
      task.assigneeAgentId,
    );
    const workflowId = this.placementPolicy.resolveWorkflow(task.departmentId, task.workflowId);
    await this.workingDirectoryPolicy.requireUsableWorkingDirectory(task.workingDirectory);
    if (outputStepId !== null) this.assertStepMakesResult(workflowId, outputStepId);
    if (request.delivery !== null) {
      requireUsableAction(this.actionRepository, request.delivery.actionId);
      this.assertAgentCanWriteOutbox(task.departmentId, workflowId, outputStepId, assigneeAgentId);
    }
    return {
      timing: request.timing,
      reviewPolicy: request.reviewPolicy,
      outputStepId,
      delivery: request.delivery,
      template: task,
    };
  }

  /** The agent that makes the result writes what to send: it must be able to write files. */
  private assertAgentCanWriteOutbox(
    departmentId: string,
    workflowId: string | null,
    outputStepId: string | null,
    assigneeAgentId: string,
  ): void {
    const workflow =
      workflowId === null
        ? undefined
        : this.workflowRepository.findWorkflowById(workflowId)?.toState();
    const step =
      workflow?.enforce === true ? chooseOutputStep(workflow.steps, outputStepId) : undefined;
    if (step !== undefined && !canMakeResult(step)) {
      throw new ValidationError('Quy trình không có bước nào do agent làm ra nội dung để gửi.', {
        code: 'SCHEDULE_OUTPUT_STEP_INVALID',
      });
    }
    const writers = this.staffDirectory
      .listDepartmentStaff(departmentId)
      .filter((member) =>
        step === undefined
          ? member.agentId === assigneeAgentId
          : isSameRole(member.role, step.ownerRole),
      )
      .map((member) => this.staffDirectory.readEngineSnapshot(member.agentId));
    if (
      !writers.some(
        (agent) => agent?.accessLevel === 'edit_workspace' && agent.provider !== 'custom_api',
      )
    ) {
      throw new ValidationError(
        'Agent làm ra nội dung phải có quyền sửa file và không dùng Custom API, để ghi được nội dung cần gửi.',
        { code: 'SCHEDULE_AGENT_CANNOT_WRITE' },
      );
    }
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
