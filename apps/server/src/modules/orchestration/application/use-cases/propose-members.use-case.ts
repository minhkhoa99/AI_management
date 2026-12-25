import { Inject, Injectable } from '@nestjs/common';
import type { MemberProposal, ProposeMembersRequest } from '@aiteam/contracts';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { requireDepartment } from '../../../departments/application/use-cases/department-lookup';
import {
  DEPARTMENT_REPOSITORY,
  type DepartmentRepository,
} from '../../../departments/domain/repositories/department.repository';
import { buildMemberProposalPrompt, interpretMemberProposal } from '../../domain/member-proposal';
import {
  ONE_SHOT_AGENT_RUNNER,
  type OneShotAgentRunner,
  STAFF_DIRECTORY,
  type StaffDirectory,
} from '../ports/task-execution.ports';

/**
 * AI suggests members for a department, which may still be empty: the user picks the engine, not
 * an agent. Read-only, offline, one run per department at a time; nothing is saved. Never logs the
 * goal, the prompt or the answer.
 */
@Injectable()
export class ProposeMembersUseCase {
  constructor(
    @Inject(DEPARTMENT_REPOSITORY) private readonly departmentRepository: DepartmentRepository,
    @Inject(STAFF_DIRECTORY) private readonly staffDirectory: StaffDirectory,
    @Inject(ONE_SHOT_AGENT_RUNNER) private readonly agentRunner: OneShotAgentRunner,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  async proposeMembers(
    departmentId: string,
    request: ProposeMembersRequest,
  ): Promise<MemberProposal> {
    const department = requireDepartment(this.departmentRepository, departmentId);
    const existingMembers = this.staffDirectory.listDepartmentStaff(departmentId);
    const answer = await this.agentRunner.askAgentOnce({
      snapshot: {
        agentId: 'member-proposal',
        provider: request.provider,
        connectionId: request.connectionId ?? null,
        model: request.model ?? null,
        accessLevel: 'read_only',
        networkAccess: false,
      },
      prompt: buildMemberProposalPrompt({
        departmentName: department.name,
        goal: request.goal,
        existingMembers,
      }),
      runKey: `members-ai:${departmentId}`,
    });
    const proposal = interpretMemberProposal(answer, existingMembers);
    this.logger.info(
      { departmentId, provider: request.provider, memberCount: proposal.members.length },
      'member proposal written',
    );
    return proposal;
  }
}
