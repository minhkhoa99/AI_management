import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  StreamableFile,
} from '@nestjs/common';
import {
  type Delivery,
  type DeliveryAction,
  entityIdSchema,
  type ResolveDeliveryRequest,
  resolveDeliveryRequestSchema,
  type SaveDeliveryActionRequest,
  saveDeliveryActionRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import {
  DeleteDeliveryActionUseCase,
  ListDeliveryActionsUseCase,
  SaveDeliveryActionUseCase,
} from '../../application/use-cases/manage-delivery-action.use-cases';
import {
  FindDeliveryFileUseCase,
  ListDeliveriesUseCase,
  ResolveDeliveryUseCase,
} from '../../application/use-cases/view-deliveries.use-cases';

const actionIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã hành động');
const deliveryIdPipe = new ZodRequestPipe(entityIdSchema, 'Mã mục gửi');
const saveActionPipe = new ZodRequestPipe(saveDeliveryActionRequestSchema);

@Controller('api')
export class DeliveriesController {
  constructor(
    private readonly listDeliveryActionsUseCase: ListDeliveryActionsUseCase,
    private readonly saveDeliveryActionUseCase: SaveDeliveryActionUseCase,
    private readonly deleteDeliveryActionUseCase: DeleteDeliveryActionUseCase,
    private readonly listDeliveriesUseCase: ListDeliveriesUseCase,
    private readonly resolveDeliveryUseCase: ResolveDeliveryUseCase,
    private readonly findDeliveryFileUseCase: FindDeliveryFileUseCase,
  ) {}

  @Get('delivery-actions')
  listDeliveryActions(): DeliveryAction[] {
    return this.listDeliveryActionsUseCase.listDeliveryActions();
  }

  @Post('delivery-actions')
  createDeliveryAction(@Body(saveActionPipe) request: SaveDeliveryActionRequest): DeliveryAction {
    return this.saveDeliveryActionUseCase.createDeliveryAction(request);
  }

  @Put('delivery-actions/:actionId')
  updateDeliveryAction(
    @Param('actionId', actionIdPipe) actionId: string,
    @Body(saveActionPipe) request: SaveDeliveryActionRequest,
  ): DeliveryAction {
    return this.saveDeliveryActionUseCase.updateDeliveryAction(actionId, request);
  }

  @Delete('delivery-actions/:actionId')
  @HttpCode(204)
  deleteDeliveryAction(@Param('actionId', actionIdPipe) actionId: string): void {
    this.deleteDeliveryActionUseCase.deleteDeliveryAction(actionId);
  }

  @Get('delivery-actions/:actionId/deliveries')
  listActionDeliveries(@Param('actionId', actionIdPipe) actionId: string): Delivery[] {
    return this.listDeliveriesUseCase.listActionDeliveries(actionId);
  }

  @Get('schedule-runs/:runId/deliveries')
  listRunDeliveries(
    @Param('runId', new ZodRequestPipe(entityIdSchema, 'Mã lần chạy')) runId: string,
  ): Delivery[] {
    return this.listDeliveriesUseCase.listRunDeliveries(runId);
  }

  @Post('deliveries/:deliveryId/resolution')
  @HttpCode(200)
  resolveDelivery(
    @Param('deliveryId', deliveryIdPipe) deliveryId: string,
    @Body(new ZodRequestPipe(resolveDeliveryRequestSchema)) request: ResolveDeliveryRequest,
  ): Delivery {
    return this.resolveDeliveryUseCase.resolveDelivery(deliveryId, request);
  }

  /** Always a download: the file was made by an agent and must not run in the UI's origin. */
  @Get('deliveries/:deliveryId/files/:field')
  downloadDeliveryFile(
    @Param('deliveryId', deliveryIdPipe) deliveryId: string,
    @Param('field') field: string,
  ): StreamableFile {
    const file = this.findDeliveryFileUseCase.findDeliveryFile(deliveryId, field);
    return new StreamableFile(createReadStream(file.storedPath), {
      type: 'application/octet-stream',
      length: file.size,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }
}
