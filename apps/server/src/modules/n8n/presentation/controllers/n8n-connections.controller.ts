import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import {
  entityIdSchema,
  type N8nConnection,
  type SaveN8nConnectionRequest,
  saveN8nConnectionRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import {
  CreateN8nConnectionUseCase,
  DeleteN8nConnectionUseCase,
  ListN8nConnectionsUseCase,
  UpdateN8nConnectionUseCase,
} from '../../application/use-cases/manage-n8n-connection.use-cases';

const connectionIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã kết nối');

@Controller('api/n8n/connections')
export class N8nConnectionsController {
  constructor(
    private readonly listN8nConnectionsUseCase: ListN8nConnectionsUseCase,
    private readonly createN8nConnectionUseCase: CreateN8nConnectionUseCase,
    private readonly updateN8nConnectionUseCase: UpdateN8nConnectionUseCase,
    private readonly deleteN8nConnectionUseCase: DeleteN8nConnectionUseCase,
  ) {}

  @Get()
  listN8nConnections(): N8nConnection[] {
    return this.listN8nConnectionsUseCase.listN8nConnections();
  }

  @Post()
  createN8nConnection(
    @Body(new ZodRequestPipe(saveN8nConnectionRequestSchema)) request: SaveN8nConnectionRequest,
  ): N8nConnection {
    return this.createN8nConnectionUseCase.createN8nConnection(request);
  }

  @Put(':connectionId')
  updateN8nConnection(
    @Param('connectionId', connectionIdPipe) connectionId: string,
    @Body(new ZodRequestPipe(saveN8nConnectionRequestSchema)) request: SaveN8nConnectionRequest,
  ): N8nConnection {
    return this.updateN8nConnectionUseCase.updateN8nConnection(connectionId, request);
  }

  @Delete(':connectionId')
  @HttpCode(204)
  deleteN8nConnection(@Param('connectionId', connectionIdPipe) connectionId: string): void {
    this.deleteN8nConnectionUseCase.deleteN8nConnection(connectionId);
  }
}
