import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import {
  entityIdSchema,
  type N8nStep,
  type SaveN8nStepRequest,
  saveN8nStepRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import {
  DeleteN8nStepUseCase,
  ListN8nStepsUseCase,
  SaveN8nStepUseCase,
} from '../../application/use-cases/manage-n8n-step.use-cases';

const stepIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã bước việc');

@Controller('api/n8n/steps')
export class N8nStepsController {
  constructor(
    private readonly listN8nStepsUseCase: ListN8nStepsUseCase,
    private readonly saveN8nStepUseCase: SaveN8nStepUseCase,
    private readonly deleteN8nStepUseCase: DeleteN8nStepUseCase,
  ) {}

  @Get()
  listN8nSteps(): N8nStep[] {
    return this.listN8nStepsUseCase.listN8nSteps();
  }

  @Post()
  createN8nStep(
    @Body(new ZodRequestPipe(saveN8nStepRequestSchema)) request: SaveN8nStepRequest,
  ): Promise<N8nStep> {
    return this.saveN8nStepUseCase.createN8nStep(request);
  }

  @Put(':stepId')
  updateN8nStep(
    @Param('stepId', stepIdPipe) stepId: string,
    @Body(new ZodRequestPipe(saveN8nStepRequestSchema)) request: SaveN8nStepRequest,
  ): Promise<N8nStep> {
    return this.saveN8nStepUseCase.updateN8nStep(stepId, request);
  }

  @Delete(':stepId')
  @HttpCode(204)
  deleteN8nStep(@Param('stepId', stepIdPipe) stepId: string): void {
    this.deleteN8nStepUseCase.deleteN8nStep(stepId);
  }
}
