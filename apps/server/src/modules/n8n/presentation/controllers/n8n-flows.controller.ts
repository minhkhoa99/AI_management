import type { ServerResponse } from 'node:http';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import {
  type CreatedN8nFlow,
  type CreateN8nFlowRequest,
  createN8nFlowRequestSchema,
  entityIdSchema,
  type N8nConnectionCheck,
  n8nFlowIdSchema,
  type N8nFlowList,
  type N8nFlowPermission,
  type N8nFlowProposal,
  type ProposeN8nFlowRequest,
  proposeN8nFlowRequestSchema,
  type ToggleN8nFlowRequest,
  type ToggleN8nFlowPermissionRequest,
  toggleN8nFlowPermissionRequestSchema,
  toggleN8nFlowRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import { CreateN8nFlowUseCase } from '../../application/use-cases/create-n8n-flow.use-case';
import {
  AllowFlowHandoverUseCase,
  CheckN8nConnectionUseCase,
  ListN8nFlowsUseCase,
  ToggleN8nFlowUseCase,
} from '../../application/use-cases/n8n-flows.use-cases';
import { ProposeN8nFlowUseCase } from '../../application/use-cases/propose-n8n-flow.use-case';

const connectionIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã kết nối');

/** Everything here calls the user's n8n server. */
@Controller('api/n8n/connections/:connectionId')
export class N8nFlowsController {
  constructor(
    private readonly checkN8nConnectionUseCase: CheckN8nConnectionUseCase,
    private readonly listN8nFlowsUseCase: ListN8nFlowsUseCase,
    private readonly toggleN8nFlowUseCase: ToggleN8nFlowUseCase,
    private readonly proposeN8nFlowUseCase: ProposeN8nFlowUseCase,
    private readonly createN8nFlowUseCase: CreateN8nFlowUseCase,
    private readonly allowFlowHandoverUseCase: AllowFlowHandoverUseCase,
  ) {}

  @Post('checks')
  @HttpCode(200)
  checkN8nConnection(
    @Param('connectionId', connectionIdPipe) connectionId: string,
  ): Promise<N8nConnectionCheck> {
    return this.checkN8nConnectionUseCase.checkN8nConnection(connectionId);
  }

  @Get('flows')
  listN8nFlows(
    @Param('connectionId', connectionIdPipe) connectionId: string,
  ): Promise<N8nFlowList> {
    return this.listN8nFlowsUseCase.listN8nFlows(connectionId);
  }

  @Post('flow-proposals')
  @HttpCode(200)
  proposeN8nFlow(
    @Param('connectionId', connectionIdPipe) connectionId: string,
    @Body(new ZodRequestPipe(proposeN8nFlowRequestSchema)) request: ProposeN8nFlowRequest,
    @Res({ passthrough: true }) { raw: response }: { raw: ServerResponse },
  ): Promise<N8nFlowProposal> {
    // The user closed the panel or the page: the AI must not go on for nobody.
    const departure = new AbortController();
    response.once('close', () => {
      if (!response.writableFinished) departure.abort();
    });
    return this.proposeN8nFlowUseCase.proposeN8nFlow(connectionId, request, departure.signal);
  }

  @Post('flows')
  createN8nFlow(
    @Param('connectionId', connectionIdPipe) connectionId: string,
    @Body(new ZodRequestPipe(createN8nFlowRequestSchema)) request: CreateN8nFlowRequest,
  ): Promise<CreatedN8nFlow> {
    return this.createN8nFlowUseCase.createN8nFlow(connectionId, request.draft);
  }

  @Patch('flows/:flowId/active')
  @HttpCode(204)
  toggleN8nFlow(
    @Param('connectionId', connectionIdPipe) connectionId: string,
    @Param('flowId', new ZodRequestPipe(n8nFlowIdSchema, 'Mã luồng')) flowId: string,
    @Body(new ZodRequestPipe(toggleN8nFlowRequestSchema)) request: ToggleN8nFlowRequest,
  ): Promise<void> {
    return this.toggleN8nFlowUseCase.toggleN8nFlow(connectionId, flowId, request.active);
  }

  @Patch('flows/:flowId/handover')
  allowFlowHandover(
    @Param('connectionId', connectionIdPipe) connectionId: string,
    @Param('flowId', new ZodRequestPipe(n8nFlowIdSchema, 'Mã luồng')) flowId: string,
    @Body(new ZodRequestPipe(toggleN8nFlowPermissionRequestSchema))
    request: ToggleN8nFlowPermissionRequest,
  ): Promise<N8nFlowPermission> {
    return this.allowFlowHandoverUseCase.allowFlowHandover(connectionId, flowId, request.allowed);
  }
}
