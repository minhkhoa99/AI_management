import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  entityIdSchema,
  type MemberProposal,
  type ProposeMembersRequest,
  proposeMembersRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import { ProposeMembersUseCase } from '../../application/use-cases/propose-members.use-case';

@Controller('api/departments')
export class MemberProposalsController {
  constructor(private readonly proposeMembersUseCase: ProposeMembersUseCase) {}

  /** Nothing is saved here (200); the user creates the members through member-batches. */
  @Post(':departmentId/member-proposals')
  @HttpCode(200)
  proposeMembers(
    @Param('departmentId', new ZodRequestPipe(entityIdSchema, 'Mã phòng ban')) departmentId: string,
    @Body(new ZodRequestPipe(proposeMembersRequestSchema)) request: ProposeMembersRequest,
  ): Promise<MemberProposal> {
    return this.proposeMembersUseCase.proposeMembers(departmentId, request);
  }
}
