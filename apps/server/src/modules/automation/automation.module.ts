import { Module } from '@nestjs/common';
import { DepartmentsModule } from '../departments/departments.module';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { ProvidersModule } from '../providers/providers.module';
import {
  DELIVERY_TRANSPORTS,
  type DeliveryTransport,
  OUTBOX_FILES,
} from './application/ports/delivery.ports';
import { GOOGLE_ACCOUNT } from './application/ports/google-account.port';
import { ConnectYoutubeUseCase } from './application/use-cases/connect-youtube.use-case';
import { CollectOutboxUseCase } from './application/use-cases/collect-outbox.use-case';
import {
  DeleteDeliveryActionUseCase,
  DeliveryActionPresenter,
  ListDeliveryActionsUseCase,
  SaveDeliveryActionUseCase,
} from './application/use-cases/manage-delivery-action.use-cases';
import { SendDeliveriesUseCase } from './application/use-cases/send-deliveries.use-case';
import { SettleDeliveriesUseCase } from './application/use-cases/settle-deliveries.use-case';
import {
  FindDeliveryFileUseCase,
  ListDeliveriesUseCase,
  ResolveDeliveryUseCase,
} from './application/use-cases/view-deliveries.use-cases';
import {
  DELIVERY_ACTION_REPOSITORY,
  DELIVERY_REPOSITORY,
} from './domain/repositories/delivery.repository';
import { CommandDeliveryTransport } from './infrastructure/adapters/command-delivery.transport';
import { FsOutboxFiles } from './infrastructure/adapters/fs-outbox-files';
import { GOOGLE_ENDPOINTS, googleEndpoints } from './infrastructure/adapters/google-endpoints';
import { GoogleOAuthAccount } from './infrastructure/adapters/google-oauth.account';
import { YoutubeDeliveryTransport } from './infrastructure/adapters/youtube-delivery.transport';
import { HttpDeliveryTransport } from './infrastructure/adapters/http-delivery.transport';
import { SmtpDeliveryTransport } from './infrastructure/adapters/smtp-delivery.transport';
import { SqliteDeliveryActionRepository } from './infrastructure/persistence/sqlite-delivery-action.repository';
import { SqliteDeliveryRepository } from './infrastructure/persistence/sqlite-delivery.repository';
import { DeliveriesController } from './presentation/controllers/deliveries.controller';
import { CreateDueTasksUseCase } from './application/use-cases/create-due-tasks.use-case';
import {
  CreateScheduleUseCase,
  DeleteScheduleUseCase,
  ListSchedulesUseCase,
  ToggleScheduleUseCase,
  UpdateScheduleUseCase,
} from './application/use-cases/manage-schedule.use-cases';
import { OldRunWorkspaces } from './application/use-cases/old-run-workspaces';
import { RunScheduleNowUseCase } from './application/use-cases/run-schedule-now.use-case';
import { ScheduleConfigurationPolicy } from './application/use-cases/schedule-configuration-policy';
import { SchedulePresenter } from './application/use-cases/schedule-presenter';
import { ScheduleRunLauncher } from './application/use-cases/schedule-run-launcher';
import { SCHEDULE_REPOSITORY } from './domain/repositories/schedule.repository';
import { DueSchedulesTrigger } from './infrastructure/adapters/due-schedules.trigger';
import { SqliteScheduleRepository } from './infrastructure/persistence/sqlite-schedule.repository';
import { SchedulesController } from './presentation/controllers/schedules.controller';

/** Schedules that create tasks by themselves and send what the agents made. */
@Module({
  imports: [DepartmentsModule, OrchestrationModule, ProvidersModule],
  controllers: [SchedulesController, DeliveriesController],
  providers: [
    { provide: SCHEDULE_REPOSITORY, useClass: SqliteScheduleRepository },
    { provide: DELIVERY_ACTION_REPOSITORY, useClass: SqliteDeliveryActionRepository },
    { provide: DELIVERY_REPOSITORY, useClass: SqliteDeliveryRepository },
    { provide: OUTBOX_FILES, useClass: FsOutboxFiles },
    HttpDeliveryTransport,
    SmtpDeliveryTransport,
    CommandDeliveryTransport,
    YoutubeDeliveryTransport,
    { provide: GOOGLE_ENDPOINTS, useValue: googleEndpoints },
    { provide: GOOGLE_ACCOUNT, useClass: GoogleOAuthAccount },
    ConnectYoutubeUseCase,
    {
      provide: DELIVERY_TRANSPORTS,
      inject: [
        HttpDeliveryTransport,
        SmtpDeliveryTransport,
        CommandDeliveryTransport,
        YoutubeDeliveryTransport,
      ],
      useFactory: (...transports: DeliveryTransport[]) => transports,
    },
    DeliveryActionPresenter,
    ListDeliveryActionsUseCase,
    SaveDeliveryActionUseCase,
    DeleteDeliveryActionUseCase,
    CollectOutboxUseCase,
    SettleDeliveriesUseCase,
    SendDeliveriesUseCase,
    ListDeliveriesUseCase,
    ResolveDeliveryUseCase,
    FindDeliveryFileUseCase,
    SchedulePresenter,
    ScheduleConfigurationPolicy,
    ScheduleRunLauncher,
    ListSchedulesUseCase,
    CreateScheduleUseCase,
    UpdateScheduleUseCase,
    ToggleScheduleUseCase,
    DeleteScheduleUseCase,
    OldRunWorkspaces,
    RunScheduleNowUseCase,
    CreateDueTasksUseCase,
    DueSchedulesTrigger,
  ],
})
export class AutomationModule {}
