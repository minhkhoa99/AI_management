import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  type DecideN8nStepRequest,
  decideN8nStepRequestSchema,
  entityIdSchema,
  type N8nStepRequest,
  type N8nStepRequestQuery,
  n8nStepRequestQuerySchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import {
  DecideStepRequestUseCase,
  ListStepRequestsUseCase,
} from '../../application/use-cases/step-requests.use-cases';

@Controller('api/n8n/step-requests')
export class N8nStepRequestsController {
  constructor(
    private readonly listStepRequestsUseCase: ListStepRequestsUseCase,
    private readonly decideStepRequestUseCase: DecideStepRequestUseCase,
  ) {}

  @Get()
  listStepRequests(
    @Query(new ZodRequestPipe(n8nStepRequestQuerySchema)) query: N8nStepRequestQuery,
  ): N8nStepRequest[] {
    return this.listStepRequestsUseCase.listStepRequests(query);
  }

  @Post(':requestId/decision')
  @HttpCode(204)
  decideStepRequest(
    @Param('requestId', new ZodRequestPipe(entityIdSchema, 'Mã việc')) requestId: string,
    @Body(new ZodRequestPipe(decideN8nStepRequestSchema)) request: DecideN8nStepRequest,
  ): void {
    this.decideStepRequestUseCase.decideStepRequest(requestId, request);
  }
}
