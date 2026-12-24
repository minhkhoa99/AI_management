import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  type ConnectionStart,
  type Delivery,
  type DeliveryAction,
  entityIdSchema,
  type ResolveDeliveryRequest,
  resolveDeliveryRequestSchema,
  type SaveDeliveryActionRequest,
  saveDeliveryActionRequestSchema,
} from '@aiteam/contracts';
import { ZodRequestPipe } from '../../../../shared/validation/zod-request.pipe';
import { ConnectYoutubeUseCase } from '../../application/use-cases/connect-youtube.use-case';
import { findVideoType, parseByteRange } from '../../domain/video-files';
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

/** The part of the Fastify reply used here (fastify itself is not a dependency of ours). */
interface ReplyHeaders {
  status(code: number): unknown;
  header(name: string, value: string): unknown;
}

@Controller('api')
export class DeliveriesController {
  constructor(
    private readonly listDeliveryActionsUseCase: ListDeliveryActionsUseCase,
    private readonly saveDeliveryActionUseCase: SaveDeliveryActionUseCase,
    private readonly deleteDeliveryActionUseCase: DeleteDeliveryActionUseCase,
    private readonly connectYoutubeUseCase: ConnectYoutubeUseCase,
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

  @Post('delivery-actions/:actionId/connection')
  async startConnection(
    @Param('actionId', actionIdPipe) actionId: string,
  ): Promise<ConnectionStart> {
    return { signInUrl: await this.connectYoutubeUseCase.startConnection(actionId) };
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

  /**
   * Opened by itself always a download: an agent made the file, it must not run in the UI's
   * origin. Only videos carry their real type and ranges, for the player on the page.
   */
  @Get('deliveries/:deliveryId/files/:field')
  downloadDeliveryFile(
    @Param('deliveryId', deliveryIdPipe) deliveryId: string,
    @Param('field') field: string,
    @Headers('range') rangeHeader: string | undefined,
    @Res({ passthrough: true }) response: ReplyHeaders,
  ): StreamableFile {
    const file = this.findDeliveryFileUseCase.findDeliveryFile(deliveryId, field);
    const videoType = findVideoType(file.storedPath);
    const range = videoType === undefined ? null : parseByteRange(rangeHeader, file.size);
    if (videoType !== undefined) response.header('accept-ranges', 'bytes');
    if (range !== null) {
      response.status(206);
      response.header('content-range', `bytes ${range.start}-${range.end}/${file.size}`);
    }
    return new StreamableFile(createReadStream(file.storedPath, range ?? {}), {
      type: videoType ?? 'application/octet-stream',
      length: range === null ? file.size : range.end - range.start + 1,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }
}
