import { Inject, Injectable } from '@nestjs/common';
import type { AddMemberBatchRequest, AgentDetail } from '@aiteam/contracts';
import {
  TRANSACTION_RUNNER,
  type TransactionRunner,
} from '../../../../shared/database/transaction-runner';
import { AddDepartmentMemberUseCase } from './add-department-member.use-case';

/** Creates several members at once, superiors first: all of them, or none. */
@Injectable()
export class AddMemberBatchUseCase {
  constructor(
    @Inject(TRANSACTION_RUNNER) private readonly transactionRunner: TransactionRunner,
    private readonly addDepartmentMemberUseCase: AddDepartmentMemberUseCase,
  ) {}

  addMemberBatch(departmentId: string, request: AddMemberBatchRequest): AgentDetail[] {
    const { members, ...engine } = request;
    return this.transactionRunner.runInTransaction(() => {
      const added: AgentDetail[] = [];
      for (const { name, role, reportsToPositionId, reportsToIndex } of members) {
        // The contract only allows an index of an earlier member.
        const superior = reportsToIndex === null ? undefined : added[reportsToIndex];
        added.push(
          this.addDepartmentMemberUseCase.addDepartmentMember(departmentId, {
            ...engine,
            name,
            role,
            reportsToPositionId: superior?.positionId ?? reportsToPositionId,
          }),
        );
      }
      return added;
    });
  }
}
